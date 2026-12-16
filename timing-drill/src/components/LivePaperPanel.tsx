import { memo, useCallback, useEffect, useState } from "react";
import { fetchLivePaperStatus } from "../api";
import { formatKrw, formatSignedPct, t, useLocale } from "../i18n";
import type { LivePaperStatus } from "../types";

/**
 * 실전 데이터 섀도 모의투자 패널.
 * 서버(analyzer)가 매일 미국 마감 30분 전에 판단한 가상 매매 내역을 게임 화면에서 보여준다.
 * 서버에 모델이 없거나 연결이 안 되면 게임 플레이를 막지 않고 안내 문구만 남긴다.
 */
export const LivePaperPanel = memo(function LivePaperPanel() {
  useLocale();
  const [status, setStatus] = useState<LivePaperStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchLivePaperStatus();
      setStatus(res);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const returnPct = status?.total_return_pct ?? 0;
  const returnClass = returnPct > 0 ? "up" : returnPct < 0 ? "down" : "";

  return (
    <section className="livepaper-panel" aria-label={t("livepaper.title")}>
      <div className="tracker-head">
        <span className="tracker-title">{t("livepaper.title")}</span>
        <button
          type="button"
          className="livepaper-refresh"
          onClick={() => void load()}
          disabled={refreshing}
        >
          {t("livepaper.refresh")}
        </button>
      </div>
      <p className="livepaper-subtitle">{t("livepaper.subtitle")}</p>

      {failed && !status ? (
        <p className="tracker-log-empty">{t("livepaper.error")}</p>
      ) : !status ? (
        <p className="tracker-log-empty">{t("livepaper.running")}…</p>
      ) : (
        <>
          <div className="tracker-metrics">
            <span>
              <strong className={returnClass} translate="no">
                {formatKrw(status.equity_krw)}
              </strong>{" "}
              <strong className={returnClass} translate="no">
                {formatSignedPct(returnPct)}
              </strong>
            </span>
            <span>
              {status.position ? (
                <>
                  {t("livepaper.holding")}{" "}
                  <strong translate="no">{status.position.symbol}</strong>
                </>
              ) : (
                t("livepaper.cash")
              )}
            </span>
          </div>

          {!status.model_available && <p className="livepaper-note">{t("livepaper.modelOff")}</p>}
          {status.running && (
            <p className="livepaper-note" translate="no">
              {t("livepaper.running")} · {status.progress}
            </p>
          )}
          {status.last_run_at && (
            <p className="livepaper-note">
              {t("livepaper.lastRun")}{" "}
              <span translate="no">{status.last_run_at.slice(0, 16).replace("T", " ")}</span>
            </p>
          )}

          <div className="tracker-log">
            {status.recent_trades.length === 0 ? (
              <p className="tracker-log-empty">{t("livepaper.empty")}</p>
            ) : (
              <ul>
                {status.recent_trades.map((trade, index) => (
                  <li key={`${trade.date}-${trade.symbol}-${trade.action}-${index}`}>
                    <span
                      className={`tracker-log-action ${trade.action === "BUY" ? "up" : "down"}`}
                      translate="no"
                    >
                      {trade.action}
                    </span>
                    <span className="tracker-log-day" translate="no">
                      {trade.date.slice(5)}
                    </span>
                    <strong translate="no">{trade.symbol}</strong>
                    {trade.pnl_pct !== undefined && (
                      <strong
                        className={trade.pnl_pct > 0 ? "up" : trade.pnl_pct < 0 ? "down" : ""}
                        translate="no"
                      >
                        {formatSignedPct(trade.pnl_pct)}
                      </strong>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
});
