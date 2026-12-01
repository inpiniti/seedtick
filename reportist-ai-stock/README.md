# reportist-ai-stock

12동물 전문가가 종목 분석을 바통 터치하는 **실시간 릴레이 무대**입니다.
`@seedtick/dialogue-engine`의 캔버스 위에 게이트웨이 SSE 이벤트를 대본으로 이어 붙여 재연합니다.

## 실행

```bash
npm install
npm run dev      # http://localhost:5179
npm run typecheck
npm run build
```

게이트웨이가 `http://127.0.0.1:3000`에서 떠 있으면 `/v1`, `/health` 요청이 Vite 프록시를 통해 전달됩니다.
게이트웨이가 없어도 **샘플 데모 보기**로 12단계 릴레이를 그대로 확인할 수 있습니다.

## 구조

```
UI (App) → gateway POST /v1/stock-stage/relay (SSE) → analyzer tools
         → RelayStepEvent 12개 → stageToSceneplay() → dialogue-engine canvas
```

- `src/services/relay.ts` — SSE 스트림 파싱, `[DONE]` 처리, 오류 이벤트 변환
- `src/stageToSceneplay.ts` — 단계를 `ROLE/BEAT/TO/LINE` 대본으로 변환
- `src/DialogueStage.tsx` — 역할이 바뀔 때만 배우를 세우고, 새 대사만 무대에 반영
- `src/RelayChainPanel.tsx` — 12명의 판단·모델·소요 시간·바통 메모 기록
- `src/data/specialists.ts` — 전문가 순서와 샘플 데이터

## 설정

- 시장: `AUTO` / `KR` / `US`
- 정책: `fast` (hy4 고속), `deep` (DeepSeek 우선, 8초 초과 시 hy4), `auto` (멀티풀 자동)
- 성향: `beginner` / `active` / `office`

## 유의사항

투자 판단·주문 실행이 아닌 **분석·학습용 재연**입니다. 실제 매매와 무관합니다.
