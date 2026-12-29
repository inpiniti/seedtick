import { LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { useAuthSession } from '../useAuthSession';

export function AuthControl() {
  const { session, pending, message, login, logout, expiresLabel } = useAuthSession();

  return (
    <div className="auth-control">
      {session ? (
        <>
          <span
            className="auth-status"
            title={`${session.payload.sub} · ${expiresLabel} 만료`}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            <span className="auth-status-text">
              로그인됨 · <strong>{session.payload.sub}</strong> · 만료일 {expiresLabel}
            </span>
          </span>
          <button type="button" className="auth-button" onClick={logout}>
            <LogOut size={14} aria-hidden="true" />
            로그아웃
          </button>
        </>
      ) : (
        <button
          type="button"
          className="auth-button auth-button-primary"
          onClick={login}
          disabled={pending}
          aria-busy={pending}
        >
          <LogIn size={14} aria-hidden="true" />
          {pending ? '로그인 창 확인 중…' : 'Auth 로그인'}
        </button>
      )}
      <span
        className={`auth-message${message ? ' is-visible' : ''}${
          message?.kind === 'error' ? ' is-error' : ''
        }`}
        role={message?.kind === 'error' ? 'alert' : 'status'}
        aria-live={message?.kind === 'error' ? 'assertive' : 'polite'}
        aria-atomic="true"
      >
        {message?.text ?? ''}
      </span>
    </div>
  );
}
