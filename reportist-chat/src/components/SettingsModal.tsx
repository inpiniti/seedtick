// components/SettingsModal.tsx - 게이트웨이 설정 모달 (Auth 로그인 + 시크릿 폴백)

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Key,
  Link2,
  LogIn,
  LogOut,
  RotateCcw,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { GatewayConfig } from '../types/chat.ts';
import {
  AUTH_SERVICE_URL,
  DEFAULT_CONFIG,
  MISSING_CREDENTIAL_MESSAGE,
  buildAuthRedirectUrl,
  checkGatewayHealth,
  clearAuthToken,
  getAuthTokenInfo,
  hasGatewayCredential,
  normalizeBaseUrl,
  saveAuthToken,
  type AuthTokenInfo,
} from '../services/api.ts';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: GatewayConfig;
  onSaveConfig: (config: GatewayConfig) => void;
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

interface SettingsModalContentProps {
  onClose: () => void;
  config: GatewayConfig;
  onSaveConfig: (config: GatewayConfig) => void;
}

const SettingsModalContent: React.FC<SettingsModalContentProps> = ({
  onClose,
  config,
  onSaveConfig,
}) => {
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [secret, setSecret] = useState(config.gatewaySecret);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<'success' | 'fail' | null>(null);
  const [testMessage, setTestMessage] = useState('');

  // Auth 로그인 상태
  const [authInfo, setAuthInfo] = useState<AuthTokenInfo | null>(() => getAuthTokenInfo());
  const [authPending, setAuthPending] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [authError, setAuthError] = useState(false);
  const popupRef = useRef<Window | null>(null);

  // Auth 팝업 로그인 결과 수신 (origin·type·token 검증)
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
        setAuthMessage('로그인 토큰이 만료되었거나 형식이 올바르지 않아요. 다시 로그인해 주세요.');
        return;
      }

      setAuthInfo(getAuthTokenInfo());
      setAuthPending(false);
      setAuthError(false);
      setAuthMessage('Auth로 로그인했어요. 이제 시크릿을 입력하지 않아도 돼요.');
      setTestResult(null);
      setTestMessage('');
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

  // 사용자가 로그인 창을 직접 닫은 경우 대기 상태 해제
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
      // 포커스 이동 실패는 무시
    }
  };

  const handleAuthLogout = () => {
    clearAuthToken();
    setAuthInfo(null);
    setAuthPending(false);
    setAuthError(false);
    setAuthMessage('로그아웃했어요. 직접 입력한 시크릿은 계속 사용할 수 있어요.');
    setTestResult(null);
    setTestMessage('');
    // Auth 서비스 세션 쿠키도 정리 (실패해도 로컬 로그아웃은 유지)
    fetch(`${AUTH_SERVICE_URL}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {
      // 서비스에 연결할 수 없어도 로컬 토큰은 이미 삭제했어요
    });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    setTestMessage('');
    const cleanUrl = normalizeBaseUrl(baseUrl);
    setBaseUrl(cleanUrl);
    const candidateConfig: GatewayConfig = { baseUrl: cleanUrl, gatewaySecret: secret };

    if (!hasGatewayCredential(candidateConfig)) {
      setTesting(false);
      setTestResult('fail');
      setTestMessage(MISSING_CREDENTIAL_MESSAGE);
      return;
    }

    const ok = await checkGatewayHealth(candidateConfig);
    setTesting(false);
    setTestResult(ok ? 'success' : 'fail');
    setTestMessage(
      ok
        ? '연결이 원활해요!'
        : '게이트웨이에 응답이 없어요. 잠시 뒤에 다시 확인해 주세요.'
    );
  };

  const handleSave = () => {
    const cleanUrl = normalizeBaseUrl(baseUrl);
    onSaveConfig({ baseUrl: cleanUrl, gatewaySecret: secret });
    onClose();
  };

  const handleReset = () => {
    setBaseUrl(DEFAULT_CONFIG.baseUrl);
    setSecret(DEFAULT_CONFIG.gatewaySecret);
    setTestResult(null);
    setTestMessage('');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card settings-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <h2 className="modal-title">게이트웨이 설정</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="설정 닫기">
            <X size={20} />
          </button>
        </div>

        <div className="settings-body">
          <div className="setting-item">
            <label className="setting-label" htmlFor="settings-base-url">
              <Link2 size={16} />
              <span>AI Gateway URL</span>
            </label>
            <input
              id="settings-base-url"
              type="text"
              className="setting-input"
              placeholder="예: https://seedtick-ai-gateway.vercel.app"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <p className="setting-hint">
              기본 배포 게이트웨이(https://seedtick-ai-gateway.vercel.app) 또는 로컬 게이트웨이 주소예요.
            </p>
          </div>

          {/* Auth 로그인 */}
          <div className="setting-item">
            <span className="setting-label" id="settings-auth-label">
              <ShieldCheck size={16} />
              <span>Auth 로그인</span>
            </span>
            <div className="auth-panel" role="group" aria-labelledby="settings-auth-label">
              <p className="auth-status" aria-live="polite">
                {authInfo
                  ? `Auth 로그인됨 · 만료일 ${formatExpiry(authInfo.exp)}`
                  : '아직 로그인하지 않았어요. Auth로 로그인하면 시크릿을 직접 입력하지 않아도 돼요.'}
              </p>
              <div className="auth-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={handleAuthLogin}
                  disabled={authPending}
                >
                  <LogIn size={15} />
                  <span>{authPending ? '로그인 창 확인 중...' : 'Auth로 로그인'}</span>
                </button>
                {authInfo && (
                  <button type="button" className="ghost-btn" onClick={handleAuthLogout}>
                    <LogOut size={15} />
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

          <div className="setting-item">
            <label className="setting-label" htmlFor="settings-gateway-secret">
              <Key size={16} />
              <span>Gateway Secret (직접 입력)</span>
            </label>
            <input
              id="settings-gateway-secret"
              type="password"
              className="setting-input"
              placeholder="게이트웨이 시크릿 키 입력(선택)"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="off"
            />
            <p className="setting-hint">
              Auth 로그인을 쓰면 시크릿을 직접 입력하지 않아도 돼요. 직접 입력한 시크릿도 계속 사용할 수 있어요.
            </p>
          </div>

          {/* 연결 테스트 */}
          <div className="connection-test-row">
            <button
              type="button"
              className="secondary-btn"
              onClick={handleTestConnection}
              disabled={testing}
            >
              <Activity size={15} />
              <span>{testing ? '연결 확인 중...' : '게이트웨이 연결 테스트'}</span>
            </button>

            <span role="status" aria-live="polite">
              {testResult && (
                <span className={`test-badge ${testResult}`}>
                  {testMessage ||
                    (testResult === 'success'
                      ? '연결이 원활해요!'
                      : '게이트웨이에 응답이 없어요')}
                </span>
              )}
            </span>
          </div>
        </div>

        <div className="modal-footer space-between">
          <button type="button" className="ghost-btn" onClick={handleReset}>
            <RotateCcw size={14} />
            <span>기본값으로 복원</span>
          </button>

          <div className="footer-actions">
            <button type="button" className="ghost-btn" onClick={onClose}>
              닫기
            </button>
            <button type="button" className="primary-btn" onClick={handleSave}>
              <Save size={16} />
              <span>저장하기</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
}) => {
  if (!isOpen) return null;
  return <SettingsModalContent onClose={onClose} config={config} onSaveConfig={onSaveConfig} />;
};
