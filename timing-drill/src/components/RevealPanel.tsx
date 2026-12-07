import { useRef } from "react";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";
import type { DecisionResult } from "../types";

interface RevealPanelProps {
  result: DecisionResult;
  isGameOver?: boolean;
  /** 데스크탑 사이드바에서만 판정·체결가·미래 도달률을 추가로 노출한다. */
  detailed?: boolean;
  onNext: () => void;
  onRestart: () => void;
}

function signed(value: number, suffix = ""): string {
  return `${value > 0 ? "+" : ""}${value.toLocaleString("ko-KR")}${suffix}`;
}

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function price(value: number | null): string {
  return value === null ? "—" : value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

export function RevealPanel({
  result,
  isGameOver = false,
  detailed = false,
  onNext,
  onRestart,
}: RevealPanelProps) {
  const scope = useRef<HTMLElement | null>(null);
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  const pnlTone = result.pnl_pct > 0 ? "up" : result.pnl_pct < 0 ? "down" : "";
  // 구버전 분석기는 game_days를 보내지 않는다. 누적 일수와 같은 최소 1일 기준을 쓴다.
  const usedDays = Math.max(1, result.game_days);
  const turnReturnText = result.instant
    ? "반영 없음"
    : isSell
      ? signedPct(result.pnl_pct)
      : "0.00%";
  const turnMoneyText = result.instant
    ? "기록에 반영하지 않아요"
    : isSell
      ? `${signed(result.pnl_krw)}원`
      : "진입하지 않았어요";

  const showReturnOdometer = !result.instant && isSell;
  const returnOdoRef = useOdometer(result.pnl_pct, signedPct, 0);

  useGSAP(
    () => {
      if (!scope.current || prefersReducedMotion()) return;
      const targets = scope.current.querySelectorAll(".reveal-item, .reveal-actions");
      gsap.fromTo(
        targets,
        { y: 18, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.42,
          stagger: 0.065,
          ease: EASE.slide,
          clearProps: "transform,opacity",
        },
      );
    },
    { scope, dependencies: [result], revertOnUpdate: true },
  );

  return (
    <section className="reveal" aria-label="해답" ref={scope}>
      <div className="reveal-grid">
        <div className="reveal-item">
          <span className="reveal-label">이번 턴 수익률</span>
          <strong className={`reveal-value ${pnlTone}`}>
            {showReturnOdometer ? <span ref={returnOdoRef}>{turnReturnText}</span> : turnReturnText}
          </strong>
          <span className="reveal-sub">{turnMoneyText}</span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">소모한 기간</span>
          <strong className="reveal-value">
            {result.instant ? "—" : `${usedDays.toLocaleString("ko-KR")}거래일`}
          </strong>
          <span className="reveal-sub">
            {result.instant
              ? "기록에 반영하지 않아요"
              : isSell
                ? `그중 보유 ${result.holding_bars}거래일`
                : "매수 없이 관망"}
          </span>
        </div>
      </div>

      {detailed && (
        <div className="reveal-extra">
          <div className="reveal-item compact">
            <span className="reveal-label">판정</span>
            <strong className="reveal-value small">{result.verdict || "—"}</strong>
            <span className="reveal-sub">
              {result.auto_closed ? "자동 청산" : result.instant ? "즉시 청산" : "직접 결정"}
            </span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">체결가</span>
            <strong className="reveal-value small">
              {price(result.entry_fill_price)} → {price(result.exit_fill_price)}
            </strong>
            <span className="reveal-sub">슬리피지 반영가</span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">미래 최고 도달</span>
            <strong className="reveal-value small up">{signedPct(result.best_return_pct)}</strong>
            <span className="reveal-sub">{price(result.best_price)}</span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">미래 최저 도달</span>
            <strong className="reveal-value small down">{signedPct(result.worst_return_pct)}</strong>
            <span className="reveal-sub">{price(result.worst_price)}</span>
          </div>
        </div>
      )}

      <div className="reveal-actions">
        <button
          type="button"
          className="action-button primary next-button"
          data-hotkey="next"
          onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
          onClick={onNext}
        >
          {isGameOver ? "완주 결과 보기" : "다음 라운드"} <kbd>Enter</kbd>
        </button>
        <button
          type="button"
          className="action-button ghost finish-restart"
          onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
          onClick={onRestart}
        >
          새 챌린지 시작하기
        </button>
      </div>
    </section>
  );
}
