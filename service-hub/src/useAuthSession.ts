import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTH_SERVICE_URL,
  AUTH_TOKEN_STORAGE_KEY,
  authServiceOrigin,
  buildAuthPopupUrl,
  buildAuthRedirectUrl,
  clearStoredAuthToken,
  consumeOAuthCallback,
  exchangeOAuthCode,
  formatAuthExpiry,
  isTrustedAuthMessage,
  readStoredAuthSession,
  writeStoredAuthToken,
  type AuthSession,
} from './auth';

export interface AuthStatusMessage {
  kind: 'info' | 'error';
  text: string;
}

const POPUP_CLOSE_POLL_MS = 500;
const EXPIRY_CHECK_MS = 30_000;
const INFO_MESSAGE_TTL_MS = 4_000;

export interface AuthController {
  session: AuthSession | null;
  pending: boolean;
  message: AuthStatusMessage | null;
  login: () => void;
  logout: () => void;
  expiresLabel: string | null;
}

export function useAuthSession(): AuthController {
  const [session, setSession] = useState<AuthSession | null>(() => readStoredAuthSession());
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<AuthStatusMessage | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);
  const messageTimerRef = useRef<number | null>(null);
  const settledRef = useRef(false);
  const sessionRef = useRef<AuthSession | null>(session);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const clearMessageTimer = useCallback(() => {
    if (messageTimerRef.current !== null) {
      window.clearTimeout(messageTimerRef.current);
      messageTimerRef.current = null;
    }
  }, []);

  const showMessage = useCallback(
    (next: AuthStatusMessage) => {
      clearMessageTimer();
      setMessage(next);
      if (next.kind === 'info') {
        messageTimerRef.current = window.setTimeout(() => {
          setMessage(null);
          messageTimerRef.current = null;
        }, INFO_MESSAGE_TTL_MS);
      }
    },
    [clearMessageTimer]
  );

  const stopPopupPoll = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const closePopup = useCallback(() => {
    stopPopupPoll();
    const popup = popupRef.current;
    popupRef.current = null;
    if (popup && !popup.closed) {
      try {
        popup.close();
      } catch {
        // 이미 닫힌 창이면 무시한다.
      }
    }
  }, [stopPopupPoll]);

  // OAuth 2.0 리다이렉트 콜백(`?code=...&state=...`) 자동 처리
  useEffect(() => {
    const callback = consumeOAuthCallback();
    if (callback.kind === 'none') return;
    if (callback.kind === 'error') {
      showMessage({ kind: 'error', text: callback.message });
      return;
    }
    setPending(true);
    void exchangeOAuthCode(callback.code, callback.redirectUri)
      .then((token) => {
        const next = writeStoredAuthToken(token);
        if (!next) {
          showMessage({
            kind: 'error',
            text: '로그인 토큰이 만료됐거나 올바르지 않아요. 다시 로그인해 주세요.',
          });
          return;
        }
        setSession(next);
        showMessage({ kind: 'info', text: `${next.payload.sub} 계정으로 로그인했어요.` });
      })
      .catch((err) => {
        showMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : '로그인에 실패했어요. 다시 시도해 주세요.',
        });
      })
      .finally(() => {
        setPending(false);
      });
  }, [showMessage]);

  // 팝업에서 전달된 Auth 토큰을 origin·타입·형식까지 확인해 저장한다.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedAuthMessage(event, authServiceOrigin())) return;
      settledRef.current = true;
      closePopup();
      setPending(false);

      const next = writeStoredAuthToken(event.data.token);
      if (!next) {
        showMessage({
          kind: 'error',
          text: '로그인 토큰이 만료됐거나 올바르지 않아요. 다시 로그인해 주세요.',
        });
        return;
      }
      setSession(next);
      showMessage({ kind: 'info', text: `${next.payload.sub} 계정으로 로그인했어요.` });
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [closePopup, showMessage]);

  // 다른 탭에서 로그인·로그아웃한 상태도 맞춘다.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_TOKEN_STORAGE_KEY) return;
      setSession(readStoredAuthSession());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // 화면을 오래 열어둔 동안 토큰이 만료되면 로그인 상태를 내린다.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = sessionRef.current;
      if (!current) return;
      if (current.payload.exp * 1000 > Date.now()) return;
      clearStoredAuthToken();
      setSession(null);
      showMessage({ kind: 'info', text: '로그인이 만료됐어요. 다시 로그인해 주세요.' });
    }, EXPIRY_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [showMessage]);

  useEffect(() => {
    return () => {
      stopPopupPoll();
      clearMessageTimer();
    };
  }, [clearMessageTimer, stopPopupPoll]);

  const login = useCallback(() => {
    clearMessageTimer();
    setMessage(null);
    if (popupRef.current && !popupRef.current.closed) {
      try {
        popupRef.current.close();
      } catch {
        // 이미 닫힌 창이면 무시한다.
      }
    }
    stopPopupPoll();
    settledRef.current = false;

    const popup = window.open(
      buildAuthPopupUrl(),
      'seedtick-auth',
      'popup=1,width=480,height=680'
    );
    if (!popup) {
      window.location.assign(buildAuthRedirectUrl());
      return;
    }

    popupRef.current = popup;
    setPending(true);
    try {
      popup.focus();
    } catch {
      // 포커스 이동이 막혀도 로그인 흐름은 계속된다.
    }

    pollRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      stopPopupPoll();
      if (settledRef.current) return;
      setPending(false);
      popupRef.current = null;
      setMessage({
        kind: 'info',
        text: '로그인 창을 닫아서 로그인하지 않았어요. 다시 시도해 주세요.',
      });
    }, POPUP_CLOSE_POLL_MS);
  }, [clearMessageTimer, stopPopupPoll]);

  const logout = useCallback(() => {
    closePopup();
    clearStoredAuthToken();
    setSession(null);
    setPending(false);
    showMessage({ kind: 'info', text: '로그아웃했어요.' });
    fetch(`${AUTH_SERVICE_URL}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(
      () => {
        // 원격 세션 정리에 실패해도 로컬 토큰은 이미 삭제했어요
      }
    );
  }, [closePopup, showMessage]);

  return {
    session,
    pending,
    message,
    login,
    logout,
    expiresLabel: session ? formatAuthExpiry(session.payload.exp) : null,
  };
}
