import { LogIn, LogOut, ShieldCheck } from 'lucide-react';
import type { AuthController } from '../useAuthSession';

/**
 * 헤더에 붙는 Auth 팝업 로그인 컨트롤.
 * 로그인 성공 시 Auth 토큰을 우선 사용하고, 로그아웃하면 기존 실행 시크릿으로 폴백한다.
 */
export function AuthControl({ auth }: { auth: AuthController }) {
  const { session, pending, message, login, logout, expiresLabel } = auth;

  return (
    <div className="relative flex items-center gap-2">
      {session ? (
        <>
          <span
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[rgba(62,207,142,0.4)] bg-[rgba(62,207,142,0.12)] px-2.5 text-xs font-semibold text-[#8ff0c4]"
            title={`${session.payload.sub} · ${expiresLabel} 만료`}
          >
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">Auth 로그인됨</span>
            <span className="hidden max-w-[120px] truncate font-normal text-[#6fcfae] xl:inline">
              · {session.payload.sub}
            </span>
          </span>
          <button
            type="button"
            onClick={logout}
            aria-label="Auth 로그아웃"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#26262c] px-2.5 text-[13.5px] font-semibold text-[#ececf1] transition hover:bg-[#303038] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#2f6fed]"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">로그아웃</span>
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={login}
          disabled={pending}
          aria-busy={pending}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[rgba(47,111,237,0.55)] bg-[rgba(47,111,237,0.16)] px-3 text-[13.5px] font-semibold text-[#9dc0ff] transition hover:bg-[rgba(47,111,237,0.26)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#2f6fed] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <LogIn className="size-3.5" aria-hidden="true" />
          <span className="whitespace-nowrap">
            {pending ? '로그인 창 확인 중…' : 'Auth로 로그인'}
          </span>
        </button>
      )}
      <span
        role={message?.kind === 'error' ? 'alert' : 'status'}
        aria-live={message?.kind === 'error' ? 'assertive' : 'polite'}
        aria-atomic="true"
        className={
          message
            ? `absolute right-0 top-[calc(100%+8px)] z-50 w-max max-w-[320px] rounded-lg border px-3 py-2 text-xs leading-relaxed shadow-[0_16px_36px_-18px_rgba(0,0,0,0.9)] ${
                message.kind === 'error'
                  ? 'border-[rgba(242,85,90,0.45)] bg-[#1b1113] text-[#ffb3b6]'
                  : 'border-[#32323a] bg-[#17171a] text-[#c9c9d1]'
              }`
            : 'sr-only'
        }
      >
        {message?.text ?? ''}
      </span>
    </div>
  );
}
