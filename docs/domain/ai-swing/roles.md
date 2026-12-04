# 동물 위원회 역할 명세 (동물 – 역할 – 필요 데이터 – 필요 함수 – 결과)

> 모든 동물은 **지정된 함수가 돌려준 팩트 데이터만 근거로 판단**해요.
> 출력 JSON에는 공통 필드(`verdict`, `confidence`, `line`, `handoffNote`, `evidence`)와 각 동물 고유 결과 필드를 함께 담아요.
> 현재 `@seedtick/dialogue-engine` 기본 16종에 신규 3종(`eagle`, `turtle`, `beaver`)을 더해 **19마리 5개 데스크**로 시작해요.

---

## 1. 한눈에 보는 19마리 5개 데스크

| 데스크 | 실행 방식 | 동물 (ID) | 핵심 책임 |
| :--- | :--- | :--- | :--- |
| **A. 시장 국면** | 매일 · 병렬 5 | 올빼미(`owl`), 북극곰(`polar-bear`), 사슴(`deer`), 판다(`panda`), 개구리(`frog`) | 지금 증시가 4계절 중 어디인지 증거 수집 및 의견 제출 |
| **B. 발굴** | 주간/수시 · 순차 2 | 토끼(`rabbit`), 강아지(`dog`) | 주도 섹터 압축 후 스윙 후보 Top K 선정 |
| **C. 종목 심사** | 후보별 · 병렬 6 | 고양이(`cat`), 너구리(`raccoon`), 다람쥐(`squirrel`), 여우(`fox`), 곰(`bear`), 코알라(`koala`) | 후보 종목 하나의 차트·이평·타점·거래량·실적·이벤트 정밀 검증 |
| **D. 리스크·운용** | 매일/심사 후 · 순차 3 | 고슴도치(`hedgehog`), 거북이(`turtle`★), 코끼리(`elephant`) | 손절/손익비 설계, 계절별 비중·불타기 배분, 기존 보유 관리 |
| **E. 심의·복기** | 심의 2 + 주간 복기 1 | 독수리(`eagle`★), 펭귄(`penguin`), 비버(`beaver`★) | 반대 심문(레드팀), 최종 계절·SwingPlan 확정, 체결 복기 |

> ★ 표시 3종(`turtle`, `eagle`, `beaver`)은 `@seedtick/dialogue-engine`의 `ANIMAL_SPECIES`에 추가 예정이에요.

---

## 2. 공통 출력 계약 (모든 동물 공통)

```json
{
  "agentId": "owl",
  "desk": "market",
  "verdict": "우호 | 중립 | 경계",
  "confidence": 0.78,
  "line": "무대 대사 (140자 이하, 해요체)",
  "handoffNote": "다음 데스크/위원장에게 넘기는 사실 요약 한 문장",
  "evidence": ["SPY close 738.14 < SMA50 755.23", "SMA200 기울기 하락 전환"],
  "result": { "...동물별 고유 구조화 결과..." }
}
```

---

## 3. 데스크별 상세 명세 (동물 – 역할 – 필요 데이터 – 필요 함수 – 결과)

### Desk A. 시장 국면 데스크 (계절 판정 근거 수집 — 매일 장 마감 후)

| 동물 | 역할 & 근거 도서 | 필요 데이터 | 필요 함수 | 결과 (`result` 핵심 필드) |
| :--- | :--- | :--- | :--- | :--- |
| **1. 올빼미** (`owl`) | **지수 추세·4단계 판정관**<br/>미너비니(주가 4단계), 정경재(이평 배열), 리버모어(최소 저항선) | S&P500(SPY)·나스닥(QQQ)·러셀(IWM) 일봉·주봉, 20/50/150/200일선, 각 이평 20일 기울기, 52주 고점 대비 낙폭 | `get_index_stage(market)` | `stage`(1~4단계), `ma_alignment`(정배열/역배열/수렴/확산), `slope_200d`, `season_vote`(빙하기/해빙기/호황기/반락기) |
| **2. 북극곰** (`polar-bear`) | **분배일·팔로스루 데이 감시관**<br/>윌리엄 오닐(시장 방향 M, 분배일·FTD) | SPY·QQQ 최근 25거래일 일봉 OHLCV, 전일 대비 등락률·거래량 증감, 랠리 시도 일수, 팔로스루 데이(FTD) 발생 이력 | `get_distribution_and_ftd(market)` | `distribution_days_25d`(정수), `market_status`(확인된 상승/압박받는 상승/조정/랠리 시도), `ftd_date`, `ftd_valid`(bool), `season_vote` |
| **3. 사슴** (`deer`) | **시장폭(Breadth)·다이버전스 탐지관**<br/>미너비니·오닐(내부 건전성), laya `market_breadth` | 유니버스(약 520종목) 중 20/50/200일선 상회 비율 시계열, 52주 신고가/신저가 종목 수, 지수 vs 시장폭 20일 다이버전스 | `get_market_breadth(market)` | `above_ma50_pct`, `above_ma200_pct`, `new_high_low_ratio`, `divergence`(강세/약세/없음), `season_vote` |
| **4. 판다** (`panda`) | **거시경제·금리·환율·이벤트 분석관**<br/>캐시 리엔(글로벌 거시·FX·지표 이벤트) | 미 국채 10Y/2Y 금리·장단기차, 달러인덱스(DXY), USD/KRW 추세, 향후 10거래일 FOMC/CPI/고용 일정, 주요 매크로 뉴스 요약 | `get_macro_regime()`, `get_macro_calendar(days=10)` | `rate_pressure`(우호/중립/경계), `fx_krw_trend`, `upcoming_macro_risk`(high/med/low), `macro_events[]`, `season_vote` |
| **5. 개구리** (`frog`) | **시장 심리·변동성·힘의 균형 감시관**<br/>김진수(힘의 균형점), 마크 더글라스(군중 심리) | VIX 지수·20일 평균 대비 위치·기간구조(VIX/VIX3M), 공포·탐욕 지표(또는 대용 풋콜·하이일드 스프레드), 지수 20일 과매수/과매도 | `get_sentiment_volatility(market)` | `vix_level`, `vix_regime`(안정/경계/패닉/완화), `crowd_zone`(극단공포/중립/극단탐욕), `turning_signal`(바닥완화/과열경고/없음), `season_vote` |

---

### Desk B. 발굴 데스크 (섹터 압축 → 스윙 후보 선정)

| 동물 | 역할 & 근거 도서 | 필요 데이터 | 필요 함수 | 결과 (`result` 핵심 필드) |
| :--- | :--- | :--- | :--- | :--- |
| **6. 토끼** (`rabbit`) | **주도 섹터·테마 순환 헌터**<br/>유목민(테마 순환), 홍인기(주도군 선별), 오닐(업종 강도) | 미국 11개 섹터 ETF(XLK, XLF, XLE 등) 1주/1개월/3개월 SPY 대비 상대수익률, 섹터별 신고가 종목 비율, 최신 섹터 뉴스·테마 키워드 | `get_sector_rotation(market)` | `leading_sectors[]`(상위 3~4개), `lagging_sectors[]`, `theme_catalysts[]`, `focus_sectors[]` |
| **7. 강아지** (`dog`) | **트렌드 템플릿·상대강도 후보 스캐너**<br/>미너비니(트렌드 템플릿), 오닐(RS·신고가), 태쏘(신고가), systrader79(돌파 후보) | 유니버스 전 종목 일봉 기반 필터: 주가≥$5, 20일 거래대금≥$20M, 50>150>200일선, 52주 저점+30% 이상·고점-25% 이내, 60/120일 상대강도(RS) 백분위, 토끼의 `focus_sectors` | `scan_swing_candidates(market, season, focus_sectors, limit=12)` | `candidates[]` (티커, 섹터, `rs_rank`, `trend_template_pass`, `dist_52w_high_pct`, `setup_hint`), `selected_top_k[]`(최대 6~8종목) |

> **참고**: 계절이 ❄️ **빙하기**면 강아지는 매수 후보를 넘기지 않고 `watchlist_only: true`로 관찰 목록만 갱신해요.

---

### Desk C. 종목 심사 데스크 (선정된 후보 종목마다 6마리 병렬 심사)

| 동물 | 역할 & 근거 도서 | 필요 데이터 | 필요 함수 | 결과 (`result` 핵심 필드) |
| :--- | :--- | :--- | :--- | :--- |
| **8. 고양이** (`cat`) | **베이스·차트 패턴 분석관**<br/>미너비니(VCP), 오닐(컵위드핸들), 벨레즈(10패턴), 자일러(차트 패턴 63), 팔리(패턴 사이클) | 종목 1년 일봉·주봉 OHLCV, 최근 4~15주 베이스 깊이·기간, 변동성 수축 단계(T1→T2→T3 폭 감소 여부), 컵·핸들·더블바텀·플랫베이스 후보 지표, 피벗 가격 | `get_chart_patterns(symbol)` | `pattern_type`(VCP/컵위드핸들/플랫베이스/박스돌파/없음), `base_quality`(A/B/C/실패), `contractions_count`, `pivot_price`, `pivot_distance_pct` |
| **9. 너구리** (`raccoon`) | **이평 배열·캔들 맥점·멀티 타임프레임 분석관**<br/>강창권(이평·캔들), 정경재(수렴·발산), 민경인(차트의 맥), 스티브 니슨(캔들), 김형준(시간대 비교) | 주봉·일봉 이평선(5/10/20/50/150/200) 정배열·수렴도·이격도, 최근 10일 캔들 패턴(장악형·망치형·도지·위꼬리·장대양봉), 주봉-일봉 추세 일치 여부 | `get_ma_and_candles(symbol)` | `mtf_aligned`(bool), `ma_state`(정배열/수렴직전/과이격/역배열), `candle_signals[]`, `overextended`(bool) |
| **10. 다람쥐** (`squirrel`) | **박스권·눌림목·변동성 돌파 타점 설계사**<br/>태쏘(박스권), 랜드리(풀백), 래리 윌리엄스(변동성 돌파), 이영훈(장대양봉 이후 눌림), systrader79 | 최근 20/60일 박스 상단·하단, 10/20/50일선 눌림 거리(ATR 배수), ATR(14)·NATR(14), 최근 40일 장대양봉(기준봉) 여부 및 중심선, 주요 지지·저항선 가격 | `get_swing_levels(symbol)` | `setup_style`(돌파/눌림목/박스상단/해당없음), `entry_trigger_price`, `chase_limit_price`(피벗+5%), `support_levels[]`, `resistance_levels[]` |
| **11. 여우** (`fox`) | **거래량·포켓 피봇·수급 탐정**<br/>모랄레스·캐처(포켓 피봇), 박병창(수급·추세), 김진수(힘의 균형), 이영훈·민경인 | 최근 60일 거래량, 50일 평균 거래량 대비 비율, 베이스 내 거래량 마름(Dry-up) 여부, 포켓 피봇 발생 여부, 상승일/하락일 거래량 비율(Up/Down Volume Ratio), (국내 종목 시 외인·기관 순매수) | `get_volume_supply(symbol)` | `volume_dryup`(bool), `pocket_pivot`(bool), `up_down_vol_ratio`, `breakout_vol_confirmed`(bool), `supply_verdict`(매집/중립/분배) |
| **12. 곰** (`bear`) | **실적 성장·재무·거장 합의 검증관**<br/>오닐(CAN SLIM), 미너비니(SEPA), 캐시 리엔(펀더멘털 결합) + Seedtick `guru_reports` | 최근 4분기 EPS·매출 YoY 성장률 및 가속 여부, 영업이익률·ROE·부채비율·현금, 직전 실적 서프라이즈, Seedtick 13인 거장 최신 리포트/투표(`guru_votes`), DataRoma 슈퍼인베스터 보유 수 | `get_fundamental_growth(symbol)`, `get_guru_consensus(symbol)` | `eps_accelerating`(bool), `revenue_growth_pct`, `financial_risk_flags[]`, `guru_score`(있을 시), `fundamental_grade`(A/B/C/지뢰) |
| **13. 코알라** (`koala`) | **뉴스·어닝 캘린더·공시 지뢰 탐지기**<br/>강창권(뉴스 결합), 이벤트 리스크 차단 | 다음 실적 발표일(D-day), 최근 7일 뉴스 헤드라인·요약, SEC 공시/악재 키워드(유상증자·CB·감사·소송·규제·가이던스 하향), 재료 신선도 | `get_event_catalysts(symbol)` | `days_to_earnings`(int \| null), `earnings_blackout`(bool, D-3~D+1), `catalyst_summary`, `minefield_flags[]` |

---

### Desk D. 리스크·운용 데스크 (자금 관리 + 보유 종목 관리)

| 동물 | 역할 & 근거 도서 | 필요 데이터 | 필요 함수 | 결과 (`result` 핵심 필드) |
| :--- | :--- | :--- | :--- | :--- |
| **14. 고슴도치** (`hedgehog`) | **손절가·손익비(R:R) 설계사**<br/>미너비니·오닐(7~8% 손절, 추격 금지), 팔리·랜드리(목표가·손익비), 태쏘 | Desk C의 `entry_trigger_price`, `support_levels`, `resistance_levels`, `atr_14`, `natr_14`, 종목 최근 60일 갭하락 최대치 | `calc_trade_risk_reward(symbol, entry, supports, resistances)` | `stop_loss_price`, `stop_loss_pct`(최대 -8% 이내), `target_price_1`, `target_price_2`, `rr_ratio`(최소 2.0 권장), `pass`(bool) |
| **15. 거북이** (`turtle`★) | **계절 비중·포지션 사이징·피라미딩 설계사**<br/>미너비니(점진적 노출), 리버모어(피라미딩), 태쏘(비중 조절), 래리 윌리엄스(자금 관리) | 현재 계좌 총자산·현금·보유 종목·섹터 분포, 현재 계절의 비중 밴드, 통과 후보별 `stop_loss_pct`·`natr_14`, 기존 보유 중 수익권(+5% 이상) 종목의 추가 베이스 여부 | `get_portfolio_state()`, `calc_position_sizing(equity, season_band, candidates, holdings)` | `target_equity_exposure_pct`, `allocations[]`(티커, 목표비중%, 주문금액USD, `action`: `NEW_BUY` \| `PYRAMID_ADD`), `sector_check_pass`(bool) |
| **16. 코끼리** (`elephant`) | **보유 종목 관리·청산·트레일링 스톱 관리자**<br/>모랄레스·캐처(50일선 매도 규칙), 박병창(매도 타이밍), 미너비니(수익 보호) | 현재 보유 종목별 평단·현재가·수익률·보유일수·고점 대비 하락폭, 10/20/50일선 이탈 여부(거래량 동반), 클라이맥스 급등·어닝 D-day, 계절 변화 | `get_portfolio_state()`, `get_holding_health(symbol, entry_price, entry_date)` | `holding_actions[]`(티커, `action`: `HOLD` \| `TRIM_HALF` \| `TRAIL_STOP` \| `SELL_ALL`, `new_stop_price`, `reason`) |

---

### Desk E. 심의·복기 데스크 (반대 심문 → 최종 확정 → 주간 복기)

| 동물 | 역할 & 근거 도서 | 필요 데이터 | 필요 함수 | 결과 (`result` 핵심 필드) |
| :--- | :--- | :--- | :--- | :--- |
| **17. 독수리** (`eagle`★) | **레드팀 반대 심문·심리 함정 감시관**<br/>마크 더글라스(확증편향·과신 통제), 올리버 벨레즈(심리 함정) | Desk A~D 전체 의견 요약, 최근 30일 계좌 성과·연패 여부·MDD, 직전 5일 계절 판정 이력(잦은 번복 여부), 반박 대상(계절 판정·각 매수 후보) | `get_recent_decisions(days=10)`, `get_performance_metrics(days=30)` | `challenges[]`(대상, 반박 논거, `severity`: low/med/high), `bias_warnings[]`(과신/추격/잦은 전환/섹터 편중), `veto_recommendations[]` |
| **18. 펭귄** (`penguin`) | **위원장·최종 계절 판정 & SwingPlan 확정관**<br/>리버모어(인내·원칙), 마크 더글라스(일관성) | Desk A 5마리 계절 투표, Desk C~D 심사·비중·보유안, 독수리(17번) 반박안, 현재 계좌·리스크 헌법 한도 | *(직접 외부 조회 없음 — 이전 데스크 결과 종합)* | `market_season`, `season_confidence`, `target_equity_exposure_pct`, `orders[]`(매도/축소/신규/불타기), `watchlist[]`, `summary_3lines` |
| **19. 비버** (`beaver`★) | **매매 일지·주간 오답노트 복기관**<br/>올리버 벨레즈(거래일지), 마크 미너비니(사후 복기) | 주간 체결 내역(`swing_executions`), 청산 손익(R배수), 당시 각 동물의 `verdict`·`confidence`, 벤치마크(SPY, laya v3.0) 대비 성과 | `get_trade_journal(days=14)`, `get_agent_accuracy_report(days=30)` | `weekly_stats`(승률, 평균 R, 손익비, 계절별 손익), `best_and_worst_trades[]`, `agent_calibration_notes[]`, `rule_adjustment_proposals[]` |

---

## 4. 20마리 → 100마리 → 1,000마리로 늘릴 때의 확장 규칙

동물을 늘리는 것 자체는 얼마든지 가능하지만, **한 줄로 길게 세워 직렬 호출(1 → 2 → … → 1000)**하면 지연 시간·비용·문맥 손실이 폭증해요. 숫자가 커질 때는 아래 **3단계 계층 확장(Map-Reduce 위원회)**으로 늘려야 성능과 품질이 같이 올라가요.

| 규모 | 확장 방식 | 예시 | 무대 UI(`reportist-ai-stock`) 표시 |
| :--- | :--- | :--- | :--- |
| **19마리 (기본)** | 5개 데스크, 데스크 내부 병렬 | 현재 설계 | 19마리 전체 릴레이 또는 데스크별 탭 |
| **30 ~ 100마리** | **① 섹터 전담 분석가** (11개 섹터 × 1마리)<br/>**② 패턴·전략 전문가 세분화** (VCP 전담, 컵위드핸들 전담, 눌림목 전담, 공매도·옵션 전담 등)<br/>**③ 종목 심사 병렬 복제** (후보 10종목 × 6마리 = 60 워커) | 각 섹터에서 1등 종목만 뽑아 본선 진출 | **데스크 대표 동물**만 무대에 올리고, 하위 워커 근거는 드로어에서 펼침 |
| **100 ~ 1,000마리** | **① 유니버스 전수 병렬 심사** (예: S&P 500 전 종목을 경량 모델로 1차 심사 = 500 워커)<br/>**② 다중 페르소나 앙상블** (동일 종목을 보수/중립/공격 또는 서로 다른 LLM 모델 3~5개로 투표) | 1차 500 워커 → 상위 20개 2차 정밀 심사(120 워커) → 위원회 본선(19마리) | 1·2차는 히트맵/투표 요약 카드로 보여주고, 최종 19마리만 동물 무대 대본으로 재연 |

### 동물을 추가할 때의 최소 체크리스트
새 역할(동물)을 하나 추가하려면 아래 4가지만 충족해야 해요. 하나라도 없으면 기존 동물 프롬프트에 합치는 게 나아요.
1. **고유한 입력 함수(또는 독립된 해석 축)**가 있는가? (같은 데이터를 말만 바꿔 반복하면 중복)
2. **구조화된 결과 필드(`result`)**가 다음 단계 의사결정에 실제로 쓰이는가?
3. **사후 검증(비버의 정확도 리포트)**으로 이 동물이 수익률/방어력에 기여하는지 측정할 수 있는가?
4. **지연·비용 예산** 안에 들어오는가? (전수 스캔은 경량 모델/코드, 최종 심의만 상위 모델)
