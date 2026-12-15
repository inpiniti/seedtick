// GeminiModels.ts - 무료 티어에서 실제 사용 가능한 Gemini 텍스트 모델 허용 목록
//
// Google models.list에는 유료 전용(무료 쿼터 0), 이미지 생성, TTS, 임베딩, Live API 등
// 채팅으로 쓸 수 없는 모델까지 전부 포함되므로, 모델 선택 목록은 이 허용 목록으로 좁힌다.
// 기준: AI Studio 무료 티어 쿼터 페이지에서 RPM/TPM/RPD가 0이 아닌 텍스트 출력 모델.
// (0/0 모델은 Neon/Carbon/Argon/3.1 Pro 등으로 무료 쿼터가 없어 선택해도 실패한다.)
// gemini-3.5-flash는 AI Studio 목록에 없지만 무료 키로 generateContent 200을 검증해 포함한다.
// 쿼터가 바뀌면 이 목록만 갱신하면 UI 테스트 목록과 /v1/models·OpenCode 설정에 함께 반영된다.

export type GeminiSeedKind = 'text' | 'speech' | 'transcription';

export interface GeminiFreeModelSeed {
  id: string;
  /** 모델 선택기에 보이는 표시 이름 */
  name: string;
  contextLength: number;
  /** AI Studio 무료 티어 일일 요청 수(RPD) 한도 */
  freeRpd: number;
  /** 출력 종류. 없으면 텍스트 채팅 모델로 본다. */
  kind?: GeminiSeedKind;
}

export const GEMINI_FREE_TEXT_MODELS: ReadonlyArray<GeminiFreeModelSeed> = [
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Google: Gemini 3.5 Flash Lite',
    contextLength: 1048576,
    freeRpd: 500,
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Google: Gemini 3.1 Flash Lite',
    contextLength: 1048576,
    freeRpd: 500,
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Google: Gemini 3.5 Flash',
    contextLength: 1048576,
    freeRpd: 20,
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Google: Gemini 4 Hydrogen',
    contextLength: 1048576,
    freeRpd: 20,
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Google: Gemini 3.8 Flash',
    contextLength: 1048576,
    freeRpd: 20,
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Google: Gemini 3.6 Flash',
    contextLength: 1048576,
    freeRpd: 20,
  },
  {
    id: 'gemini-3-flash-preview',
    name: 'Google: Gemini 3 Flash',
    contextLength: 1048576,
    freeRpd: 20,
  },
  {
    id: 'gemini-2.5-flash-lite',
    name: 'Google: Gemini 2.5 Flash Lite',
    contextLength: 1048576,
    freeRpd: 20,
  },
  // 무료 티어(Standard)에서 무료로 제공되는 전용 음성 모델. 명시 선택 전용으로만 노출한다.
  {
    id: 'gemini-3.8-flash-tts',
    name: 'Google: Gemini 3.8 Flash TTS',
    contextLength: 32768,
    freeRpd: 20,
    kind: 'speech',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    name: 'Google: Gemini 3.8 Flash Lite TTS',
    contextLength: 32768,
    freeRpd: 20,
    kind: 'speech',
  },
  {
    id: 'gemini-transcribe-1',
    name: 'Google: Gemini Transcribe 1',
    contextLength: 1048576,
    freeRpd: 20,
    kind: 'transcription',
  },
];

export const GEMINI_SEED_BY_ID: ReadonlyMap<string, GeminiFreeModelSeed> = new Map(
  GEMINI_FREE_TEXT_MODELS.map((model) => [model.id, model])
);

export const GEMINI_FREE_MODEL_ID_SET: ReadonlySet<string> = new Set(
  GEMINI_FREE_TEXT_MODELS.map((model) => model.id)
);
