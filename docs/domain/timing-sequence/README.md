# Timing Outcome Sequence

## 도메인 정의

종목별 과거 가격 이력에서 고정된 timing 정책으로 가상 완료 거래를 생성하고, 완료 거래 결과의 순서를 학습해 다음 거래의 `(총 보유 거래일, 순수익률)` 확률분포를 예측하는 분석 전용 도메인이다. 브로커 주문이나 실제 매매를 수행하지 않는다.

## 도메인 모델

- **Sequence Research Run (애그리게잇 루트)**: 모드, 시간 분할, 목표와 실행 상태를 보유한다. `PersistentLoop`가 실행 생명주기와 챔피언 승격을 관리한다.
- **Trade Outcome (엔티티)**: 종목, 진입일, 청산일, 총 보유 거래일, 순수익률 및 보유 중 관측한 live prefix의 이력이다.
- **Outcome Pair (값 객체)**: 완료 거래의 `holding_days`는 1..60 거래일, `net_return`은 순수익률의 배율 값이다. 진행 중 거래 prefix의 `elapsed_days`는 0..60이며, 0은 진입 당일을 뜻한다. 모델 토큰은 0.1%포인트 단위이며 -100%..+100%를 벗어나면 꼬리 토큰으로 묶고, 꼬리 토큰은 정확한 수익률이 아닌 범위로 출력한다.
- **Live Prefix (값 객체)**: 현재 거래의 경과 거래일과 미실현 순수익률이다. 모델은 경과일보다 짧은 완료 기간을 예측 후보에서 제외한다.
- **Sequence Outcome Model (도메인 모델)**: 전체 과거 이력을 스트리밍 집계하고 최근 n-그램 문맥과 결합해 기간·수익률의 확률분포를 반환한다. 기대 로그성장률/일 기준 결과를 제공한다.
- **Promotion Policy (도메인 정책)**: validation 평균 로그 확률이 개선되고 holdout 가드레일을 통과한 모델 설정만 챔피언으로 승격한다.

## 핵심 불변식

1. 학습 거래는 종목별로 시간순이며, 고정된 기본 timing 정책과 기준 캐시 모델로 생성한다.
2. 한 종목의 생성 거래는 겹치지 않으며 완료 거래 이력은 종목 간 섞지 않는다.
3. 학습·검증·홀드아웃은 날짜 순으로 분리한다. 대상 거래의 미래 결과는 그 거래의 과거 prefix에 섞지 않는다.
4. 입력 이력은 최대 99,999개의 쌍까지 스트리밍 처리한다. 모델은 전체 이력의 요약 통계와 설정된 최근 문맥을 사용한다. 학습은 거래당 최대 3개의 미완료 live prefix를 표본화하며 청산 시점은 제외한다.
5. 수익률 꼬리 bin은 범위 값으로 보고하며 정확한 수익률로 취급하지 않는다.
6. 결과는 연구·분석 전용이며 주문 및 체결 로직은 포함하지 않는다.

## 데이터·기술 경로

- 가격 및 정책 입력: `persistent-lab`의 `model/v5_cache_4000.pkl` (`days`, `closes`, V5 확률·기대값·구간 정보)
- 거래 생성: `persistent_lab.projects.timing_sim.collect_chronological_trades`
- 확률 모델: `persistent_lab.projects.sequence_model.SequenceOutcomeModel`
- 실행·후보 검증·챔피언 보존: `persistent_lab.projects.timing_drill.TimingDrillAdapter`, `PersistentLoop`
- 사용자 예측: `python -m persistent_lab predict-sequence --input-json <path>`

게이트웨이 LLM은 시퀀스 모델 자체의 가중치를 학습하지 않는다. LLM은 `order`와 `smoothing`을 제안하고, 로컬 확률 모델이 거래 결과 쌍의 분포를 학습·평가한다.
