# Timing Drill

매수·매도 타이밍 감각을 연습하는 모의 트레이딩 드릴이에요. 실제 주문은 나가지 않아요.

## 어떻게 돌아가나요?

1. 랜덤으로 미국/한국 종목과 과거 시점을 고릅니다.
2. 5분봉 120봉(약 10시간)을 과거 컨텍스트로 보여주고, **미래 캔드는 서버가 숨깁니다.**
3. 1봉 = 1초로 차트가 흐릅니다. **매수 / 매도 / 패스** 버튼만 있어요.
4. 매도하거나 패스하면 그제야 미래 캔들 전체와 평가(최고·최저, 한 줄 평)를 보여줍니다.
5. "다음 라운드"를 누르면 다시 랜덤 종목·시점으로 넘어갑니다.

위쪽 작은 차트는 최근 120일 일봉 흐름이고, 동그라미가 지금 시점이에요.

## 실행

```bash
cp .env.example .env.local   # 필요하면 analyzer 주소 변경
npm install
npm run dev
```

분석기(`../reportist-analyzer`)가 `localhost:8000`에서 뜨 있어야 해요.
`VITE_ANALYZER_URL`을 지정하면 다른 주소를 쓸 수 있습니다.

```bash
cd ../reportist-analyzer
uvicorn app.main:app --port 8000 --reload
```

## 검증

```bash
npm run typecheck && npm run build
```

## 데이터 제약

Yahoo Finance 5분봉은 최근 60거래일(≈85일)만 제공합니다. 과거 120일 컨텍스트는 일봉으로 별도 조회해요.
서버 라운드 상태는 인메모리(TTL 30분)라 저장소가 필요 없고, 재시작하면 초기화됩니다.
