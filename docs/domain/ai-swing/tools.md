# 함수(도구) 카탈로그

> 동물 위원회가 판단 근거로 호출하는 **23개 결정론적 함수** 명세예요.
> 모든 함수는 `reportist-analyzer`의 `/api/tools/swing/*` 아래(또는 내부 Python 서비스)에 두고, **실패해도 빈 기본값(`available: false`)을 돌려줘 위원회 전체가 멈추지 않게** 설계해요.
> 브로커 API 키는 웹 서비스(`reportist-analyzer`, `reportist-ai-gateway`, `reportist-ai-stock`)에 두지 않아요. 계좌 정보(`get_portfolio_state`)는 로컬 PC의 `toss-broker/`가 동기화한 Supabase 스냅샷을 읽기만 해요.

---

## 1. 구현 상태 요약

| 상태 | 의미 | 함수 수 |
| :--- | :--- | :---: |
| **재활용** | `reportist-analyzer` 기존 코드·Supabase 테이블을 거의 그대로 연결 | 3 |
| **확장** | 기존 `stock_tools` 엔드포인트에 스윙용 필드를 추가·보강 | 5 |
| **신규** | 스윙 전략을 위해 새로 계산 로직/엔진 구현 | 15 |

> 기존 단타용 `/api/tools/stock/{symbol}/intraday`(5분봉 ORB·위꼬리)는 스윙 위원회에서 쓰지 않아요.

---

## 2. Desk A — 시장 국면 함수 (6개)

| # | 함수명 & 엔드포인트 | 담당 동물 | 입력 | 핵심 출력 필드 | 데이터 원천 | 상태 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 1 | `get_index_stage`<br/>`GET /api/tools/swing/market/stage` | 올빼미 | `market: US\|KR` | `indices[]` (`symbol`, `close`, `sma20/50/150/200`, `slope_50d`, `slope_200d`, `stage_hint: 1~4`, `drawdown_52w_pct`, `weekly_trend`) | Yahoo Finance 일봉·주봉 (`SPY`, `QQQ`, `IWM` / `^KS11`, `^KQ11`) | **확장**<br/>(기존 `/market/regime`) |
| 2 | `get_distribution_and_ftd`<br/>`GET /api/tools/swing/market/distribution` | 북극곰 | `market: US\|KR` | `index_symbol`, `distribution_days_25d`(정수), `distribution_dates[]`, `rally_attempt_day`, `ftd_detected`(bool), `ftd_date`, `ftd_gain_pct`, `ftd_vol_vs_prev_pct`, `status_hint` | Yahoo Finance 일봉 OHLCV (분배일: 전일 대비 ≤ -0.2% & 거래량 증가, 25거래일 롤링; FTD: 랠리 4일차 이후 +1.25% 이상 & 거래량 증가) | **신규** |
| 3 | `get_market_breadth`<br/>`GET /api/tools/swing/market/breadth` | 사슴 | `market: US\|KR` | `universe_size`, `above_ma20_pct`, `above_ma50_pct`, `above_ma200_pct`, `above_ma50_5d_ago_pct`, `new_high_52w_count`, `new_low_52w_count`, `ad_ratio_20d`, `index_vs_breadth_divergence` | 일일 배치 스냅샷 (`swing_market_snapshots`: S&P 500 + 나스닥 100 약 520종목 일봉 집계) | **신규** |
| 4 | `get_macro_regime`<br/>`GET /api/tools/swing/market/macro` | 판다 | *(없음)* | `us10y`, `us10y_20d_chg_bp`, `us2y`, `yield_spread_10y2y`, `dxy`, `dxy_trend`, `usdkrw`, `usdkrw_20d_chg_pct`, `hyg_lqd_ratio_trend`, `macro_headlines[]` | Yahoo Finance (`^TNX`, `^IRX`/`2Y`, `DX-Y.NYB`, `KRW=X`, `HYG`, `LQD`) + FRED(선택) + 매크로 RSS | **신규** |
| 5 | `get_macro_calendar`<br/>`GET /api/tools/swing/market/calendar` | 판다 | `days: int = 10` | `events[]` (`date`, `name`: FOMC/CPI/PPI/NFP/PCE, `importance`: high/med, `days_away`), `high_impact_within_3d`(bool) | 연간 고정 연준 FOMC 일정 JSON + 경제 캘린더 피드(Finnhub/FRED/TradingEconomics 무료 피드 중 1) | **신규** |
| 6 | `get_sentiment_volatility`<br/>`GET /api/tools/swing/market/sentiment` | 개구리 | `market: US\|KR` | `vix`, `vix_sma20`, `vix_ratio_vs_ma20`, `vix_term_ratio` (`^VIX / ^VIX3M`), `fear_greed_score`(0~100 또는 대용 합성 지수), `fear_greed_zone`, `rsi_spy_14` | Yahoo Finance (`^VIX`, `^VIX3M`, `SPY`) + CNN Fear & Greed (실패 시 VIX·시장폭·신고가율 기반 자체 대용 지수 폴백) | **신규** |

---

## 3. Desk B — 섹터·종목 발굴 함수 (2개)

| # | 함수명 & 엔드포인트 | 담당 동물 | 입력 | 핵심 출력 필드 | 데이터 원천 | 상태 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 7 | `get_sector_rotation`<br/>`GET /api/tools/swing/sectors` | 토끼 | `market: US\|KR` | `sectors[]` (`etf`, `name`, `ret_1w`, `ret_1m`, `ret_3m`, `rs_vs_spy_1m`, `rs_vs_spy_3m`, `above_ma50_pct`, `new_high_pct`, `rank`), `top_themes[]` | 미국 11개 SPDR 섹터 ETF (`XLK, XLF, XLE, XLV, XLI, XLY, XLP, XLU, XLB, XLRE, XLC`) + 뉴스 키워드 | **신규** |
| 8 | `scan_swing_candidates`<br/>`GET /api/tools/swing/scan` | 강아지 | `market`, `season`, `focus_sectors[]`, `limit=12` | `scanned_count`, `passed_count`, `candidates[]` (`symbol`, `name`, `sector`, `close`, `med_dvol_20m`, `rs_rank_120d`, `rs_rank_60d`, `trend_template_score`(0~8), `dist_52w_high_pct`, `dist_52w_low_pct`, `natr_14`, `ret_5d`, `setup_hint`) | 일일 배치 스냅샷 (`swing_universe_daily`: 유니버스 520종목 일봉 계산; `laya`의 `swing_factors.py` 고유모멘텀·유동성 계산식 참고) | **신규**<br/>(기존 `/hot-movers` 대체) |

---

## 4. Desk C — 종목 정밀 심사 함수 (7개)

| # | 함수명 & 엔드포인트 | 담당 동물 | 입력 | 핵심 출력 필드 | 데이터 원천 | 상태 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 9 | `get_chart_patterns`<br/>`GET /api/tools/swing/stock/{symbol}/patterns` | 고양이 | `symbol` | `base_weeks`, `base_depth_pct`, `contractions[]`(각 파동 고저폭 %), `is_vcp_candidate`(bool), `is_cup_handle_candidate`(bool), `is_flat_base`(bool), `pivot_price`, `pivot_distance_pct`, `recent_breakout_date` | Yahoo Finance 1년 일봉·주봉 OHLCV (피크-트로프 지그재그 기반 정량 패턴 탐지기) | **신규** |
| 10 | `get_ma_and_candles`<br/>`GET /api/tools/swing/stock/{symbol}/ma-candles` | 너구리 | `symbol` | `daily_mas` (5/10/20/50/150/200 및 이격도%), `weekly_mas` (10w/30w/40w), `ma_alignment`, `ma_convergence_score`(20·50·150 수렴도), `mtf_aligned`(bool), `recent_candles[]` (최근 10봉 형태 태그: 장악형·망치형·도지·장대양봉·긴위꼬리) | Yahoo Finance 1년 일봉·주봉 OHLCV | **확장**<br/>(기존 `/technicals`) |
| 11 | `get_swing_levels`<br/>`GET /api/tools/swing/stock/{symbol}/levels` | 다람쥐 | `symbol` | `box_20d` (`high`, `low`, `width_pct`), `box_60d`, `atr_14`, `natr_14`, `dist_ma10_atr`, `dist_ma20_atr`, `dist_ma50_atr`, `base_candle` (최근 40일 대량거래 장대양봉 날짜·중심선), `supports[]`, `resistances[]`, `volatility_breakout_level` | Yahoo Finance 6개월 일봉 OHLCV | **확장**<br/>(기존 `/technicals`) |
| 12 | `get_volume_supply`<br/>`GET /api/tools/swing/stock/{symbol}/volume` | 여우 | `symbol` | `vol_sma50`, `today_rvol_50d`, `dryup_days_in_base`(50일 평균 60% 이하 거래일 수), `pocket_pivot_5d`(bool, 최근 5일 내 10일 하락일 최대 거래량 돌파 양봉), `up_down_vol_ratio_50d`, `accumulation_days_20d`, `distribution_days_20d`, `kr_flow`(국내 종목 한정 외인·기관 순매수) | Yahoo Finance 6개월 일봉 OHLCV (+ 국내 종목 시 네이버 수급) | **신규** |
| 13 | `get_fundamental_growth`<br/>`GET /api/tools/swing/stock/{symbol}/fundamentals` | 곰 | `symbol` | `quarterly_eps_yoy[]`(최근 4분기), `quarterly_rev_yoy[]`, `eps_accelerating`(bool), `last_surprise_pct`, `roe_pct`, `operating_margin_pct`, `debt_to_equity`, `market_cap`, `pe_forward`, `risk_flags[]` | `yfinance` `quarterly_income_stmt` / `earnings_history` / `info` + `DataPackBuilder` | **확장**<br/>(기존 `/risk`) |
| 14 | `get_guru_consensus`<br/>`GET /api/tools/swing/stock/{symbol}/guru` | 곰 | `symbol` | `available`(bool), `report_date`, `buy_votes`, `hold_votes`, `sell_votes`, `master_summary`, `dataroma_holders_count`, `screeners[]` | Supabase `guru_reports`, `guru_votes` (기존 Seedtick DB 직접 조회) | **재활용** |
| 15 | `get_event_catalysts`<br/>`GET /api/tools/swing/stock/{symbol}/events` | 코알라 | `symbol` | `next_earnings_date`, `days_to_earnings`, `earnings_blackout`(bool, `D-3 ~ D+1`), `news[]`(최근 7일 5건), `freshness`, `keywords[]`, `minefield_flags[]`(유상증자·CB·감사·소송·가이던스 하향·SEC 8-K 경고) | `yfinance` `calendar` + 기존 `DataPackBuilder._fetch_news` + 리스크 키워드 스캐너(영문·한글 확장) | **확장**<br/>(기존 `/catalysts` + `/risk`의 비어있던 `next_earnings` 구현) |

---

## 5. Desk D — 리스크·운용 함수 (4개)

| # | 함수명 & 엔드포인트 | 담당 동물 | 입력 | 핵심 출력 필드 | 데이터 원천 | 상태 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 16 | `calc_trade_risk_reward`<br/>`POST /api/tools/swing/calc/risk-reward` | 고슴도치 | `symbol`, `entry_price`, `pivot_price`, `supports[]`, `resistances[]`, `atr_14` | `suggested_stop_price`, `stop_loss_pct`, `hard_cap_stop_price`(진입가 -8%), `effective_stop_price`(둘 중 더 높은 값), `chase_pct_from_pivot`, `within_chase_limit`(≤ +5%), `target_1`, `target_2`, `rr_ratio`, `max_60d_gap_down_pct` | 순수 계산 함수 (외부 I/O 없음) | **신규** |
| 17 | `get_portfolio_state`<br/>`GET /api/tools/swing/portfolio/state` | 거북이, 코끼리 | `account_id = "default"` | `synced_at`, `is_stale`(24시간 초과 시 true), `total_equity_usd`, `total_equity_krw`, `cash_usd`, `cash_krw`, `fx_rate`, `current_exposure_pct`, `holdings[]`(`symbol`, `sector`, `qty`, `avg_price`, `last_price`, `pnl_pct`, `weight_pct`, `entry_date`, `holding_days`, `active_stop_price`) | Supabase `swing_portfolio_snapshots` (`toss-broker/`가 매일 동기화; 섀도 모드일 때는 가상 원장 테이블 읽기) | **신규** |
| 18 | `calc_position_sizing`<br/>`POST /api/tools/swing/calc/sizing` | 거북이 | `equity_usd`, `season`, `target_exposure_pct`, `candidates[]`, `holdings[]` | `clamped_exposure_pct`(계절 밴드 클램핑 결과), `allocations[]`(`symbol`, `action`, `weight_pct`, `order_usd`, `risk_at_stop_pct`), `sector_weights{}`, `violations[]` | 순수 계산 함수 (계절별 비중 밴드·종목당 최대 20%·섹터당 한도·1회 손실 한도 1.5% 반영) | **신규** |
| 19 | `get_holding_health`<br/>`GET /api/tools/swing/holding/{symbol}/health` | 코끼리 | `symbol`, `entry_price`, `entry_date` | `current_price`, `pnl_pct`, `mfe_pct`(보유 중 최대 수익), `mae_pct`(보유 중 최대 역행), `drawdown_from_peak_pct`, `below_ma10`, `below_ma20`, `below_ma50_on_high_vol`(bool), `climax_top_signal`(bool), `days_to_earnings`, `trailing_stop_suggestion` | Yahoo Finance 일봉 + `get_event_catalysts` | **신규** |

---

## 6. Desk E — 심의·복기 함수 (4개)

| # | 함수명 & 엔드포인트 | 담당 동물 | 입력 | 핵심 출력 필드 | 데이터 원천 | 상태 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 20 | `get_recent_decisions`<br/>`GET /api/tools/swing/history/decisions` | 독수리 | `days: int = 10` | `decisions[]`(`date`, `season`, `confidence`, `target_exposure_pct`, `orders_count`), `season_flip_count_10d`(잦은 계절 번복 감지용) | Supabase `swing_plans` | **재활용/신규 테이블** |
| 21 | `get_performance_metrics`<br/>`GET /api/tools/swing/history/performance` | 독수리 | `days: int = 30` | `return_pct`, `mdd_pct`, `win_rate_pct`, `avg_r`, `loss_streak`, `spy_return_pct`, `laya_v3_return_pct` | Supabase `swing_executions` + `swing_portfolio_snapshots` | **신규** |
| 22 | `get_trade_journal`<br/>`GET /api/tools/swing/journal/trades` | 비버 | `days: int = 14` | `closed_trades[]`(`symbol`, `entry_date`, `exit_date`, `entry_price`, `exit_price`, `pnl_usd`, `pnl_pct`, `r_multiple`, `exit_reason`, `plan_id`, `entry_season`, `exit_season`), `open_trades[]` | Supabase `swing_executions` + `swing_plans` 조인 | **신규** |
| 23 | `get_agent_accuracy_report`<br/>`GET /api/tools/swing/journal/agent-accuracy` | 비버 | `days: int = 30` | `agents[]`(`agentId`, `total_calls`, `favorable_avg_ret_5d`, `caution_avg_ret_5d`, `caution_stopout_avoid_rate`, `brier_like_calibration`), `season_accuracy{}` | Supabase `swing_deliberation_logs` + 이후 실제 수익률 사후 매칭 | **신규** |

---

## 7. 배치 계산과 온디맨드 계산의 경계

`reportist-analyzer`(HF Space)에서 요청 때마다 520종목을 매번 다운로드하면 느리고 레이트 리밋에 걸려요. 그래서 함수를 두 층으로 나눠요.

| 구분 | 대상 함수 | 실행 시점 | 응답 속도 |
| :--- | :--- | :--- | :---: |
| **일일 배치 스냅샷** | #3 `get_market_breadth`, #7 `get_sector_rotation`, #8 `scan_swing_candidates` | 미국장 마감 후 1일 1회 (`06:15 KST`) 배치 계산 → Supabase 캐시 | < 100ms |
| **온디맨드 + 당일 캐시** | #1, #2, #4, #5, #6, #9~#15, #19 | 위원회 심의 또는 UI 조회 시 호출, 당일 TTL 캐시 | 0.5 ~ 2초 |
| **순수 계산 / DB 조회** | #16, #17, #18, #20~#23 | 실시간 호출 | < 100ms |
