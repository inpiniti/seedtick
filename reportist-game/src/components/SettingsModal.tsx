// components/SettingsModal.tsx - AI Gateway 설정 모달 (Seedtick Auth 로그인 + 시크릿 폴백)
import React, { useEffect, useRef, useState } from 'react';
import { X, Check, Server, Key, RotateCcw, ShieldCheck, LogIn, LogOut } from 'lucide-react';
import {
  AUTH_SERVICE_URL,
  DEFAULT_GATEWAY_URL,
  DEFAULT_GATEWAY_SECRET,
  buildAuthRedirectUrl,
  clearAuthToken,
  getAuthTokenInfo,
  loadGatewayConfig,
  saveAuthToken,
  saveGatewayConfig,
  type AuthTokenInfo,
  type GatewayConfig,
} from '../services/decisionsApi.ts';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function getAuthServiceOrigin(): string | null {
  try {
    return new URL(AUTH_SERVICE_URL).origin;
  } catch {
    return null;
  }
}

const AUTH_SERVICE_ORIGIN = getAuthServiceOrigin();

function formatExpiry(exp: number): string {
  const date = new Date(exp * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const SettingsModalContent: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [config, setConfig] = useState<GatewayConfig>(loadGatewayConfig);
  const [isSaved, setIsSaved] = useState(false);

  const [authInfo, setAuthInfo] = useState<AuthTokenInfo | null>(() => getAuthTokenInfo());
  const [authPending, setAuthPending] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [authError, setAuthError] = useState(false);
  const popupRef = useRef<Window | null>(null);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!AUTH_SERVICE_ORIGIN || event.origin !== AUTH_SERVICE_ORIGIN) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;
      const data: unknown = event.data;
      if (!data || typeof data !== 'object') return;
      const record = data as Record<string, unknown>;
      if (record.type !== 'seedtick-auth') return;

      if (typeof record.token !== 'string' || !record.token.trim()) {
        setAuthPending(false);
        setAuthError(true);
        setAuthMessage('로그인 응답에 토큰이 없어요. 다시 로그인해 주세요.');
        return;
      }

      if (!saveAuthToken(record.token)) {
        setAuthPending(false);
        setAuthError(true);
        setAuthMessage('로그인 토큰이 만료됐거나 올바르지 않아요. 다시 로그인해 주세요.');
        return;
      }

      setAuthInfo(getAuthTokenInfo());
      setAuthPending(false);
      setAuthError(false);
      setAuthMessage('Seedtick Auth로 로그인했어요. 이제 시크릿을 입력하지 않아도 돼요.');
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
      popupRef.current = null;
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
      popupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!authPending) return;
    const timer = window.setInterval(() => {
      const popup = popupRef.current;
      if (popup && popup.closed) {
        popupRef.current = null;
        setAuthPending(false);
        setAuthError(false);
        setAuthMessage('로그인 창을 닫았어요. 로그인이 필요하면 다시 시도해 주세요.');
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [authPending]);

  const handleAuthLogin = () => {
    if (!AUTH_SERVICE_ORIGIN) {
      setAuthError(true);
      setAuthMessage('Auth 서비스 주소를 확인할 수 없어요. 잠시 뒤에 다시 시도해 주세요.');
      return;
    }
    const loginUrl = `${AUTH_SERVICE_URL}/login?popup=1&origin=${encodeURIComponent(window.location.origin)}`;
    const popup = window.open(loginUrl, 'seedtick-auth-login', 'popup=yes,width=480,height=720');
    if (!popup) {
      // 팝업이 차단되면 OAuth 2.0 리다이렉트 방식으로 자동 전환해요
      window.location.assign(buildAuthRedirectUrl());
      return;
    }
    popupRef.current = popup;
    setAuthPending(true);
    setAuthError(false);
    setAuthMessage('로그인 창에서 로그인을 마쳐 주세요.');
    try {
      popup.focus();
    } catch {
      // 포커스 이동 실패는 무시해요
    }
  };

  const handleAuthLogout = () => {
    clearAuthToken();
    setAuthInfo(null);
    setAuthPending(false);
    setAuthError(false);
    setAuthMessage('로그아웃했어요.');
    fetch(`${AUTH_SERVICE_URL}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(
      () => {
        // 원격 쿠키 정리 실패 시에도 로컬 토큰은 이미 삭제했어요
      }
    );
  };

  const handleSave = () => {
    saveGatewayConfig(config);
    setIsSaved(true);
    setTimeout(() => {
      setIsSaved(false);
      onClose();
    }, 600);
  };

  const handleReset = () => {
    const def = {
      baseUrl: DEFAULT_GATEWAY_URL,
      gatewaySecret: DEFAULT_GATEWAY_SECRET,
    };
    setConfig(def);
    saveGatewayConfig(def);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="flex items-center gap-2">
            <Server size={18} className="text-blue-600" />
            <h3 className="modal-title">AI 게이트웨이 설정</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-desc">
            Decisions API를 호출할 <code>reportist-ai-gateway</code> 주소와 인증을 설정해요.
          </p>

          <div className="form-group">
            <span className="form-label" id="game-auth-label">
              <ShieldCheck size={14} /> Seedtick Auth 로그인
            </span>
            <div className="auth-panel" role="group" aria-labelledby="game-auth-label">
              <p className="auth-status" aria-live="polite">
                {authInfo
                  ? `${authInfo.sub} 계정으로 로그인했어요 · 만료 ${formatExpiry(authInfo.exp)}`
                  : 'Seedtick Auth로 로그인하면 시크릿을 직접 입력하지 않아도 돼요.'}
              </p>
              <div className="auth-actions">
                <button
                  type="button"
                  className="auth-login-btn"
                  onClick={handleAuthLogin}
                  disabled={authPending}
                >
                  <LogIn size={14} />
                  <span>{authPending ? '로그인 창 확인 중...' : 'Seedtick Auth로 로그인'}</span>
                </button>
                {authInfo && (
                  <button type="button" className="cancel-btn" onClick={handleAuthLogout}>
                    <LogOut size={14} />
                    <span>로그아웃</span>
                  </button>
                )}
              </div>
              {authMessage && (
                <p
                  className={`auth-message ${authError ? 'error' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  {authMessage}
                </p>
              )}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="game-gateway-url">
              <Server size={14} /> Gateway Base URL
            </label>
            <input
              id="game-gateway-url"
              type="text"
              className="form-input"
              value={config.baseUrl}
              onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
              placeholder={DEFAULT_GATEWAY_URL}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="game-gateway-secret">
              <Key size={14} /> Gateway Secret (직접 입력 · 선택)
            </label>
            <input
              id="game-gateway-secret"
              type="password"
              className="form-input"
              value={config.gatewaySecret}
              onChange={(e) => setConfig({ ...config, gatewaySecret: e.target.value })}
              placeholder="Auth 로그인을 쓰면 비워 두어도 돼요"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="action-btn-sm" onClick={handleReset}>
            <RotateCcw size={14} />
            <span>기본값 복원</span>
          </button>

          <div className="flex gap-2">
            <button type="button" className="cancel-btn" onClick={onClose}>
              닫기
            </button>
            <button type="button" className="save-btn" onClick={handleSave}>
              {isSaved ? <Check size={16} /> : null}
              <span>{isSaved ? '저장했어요' : '저장하기'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;
  return <SettingsModalContent onClose={onClose} />;
};
