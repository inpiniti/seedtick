// docs/prompts.md의 템플릿을 코드화. 날짜·요일은 호출 시점에 주입한다.

const JSON_ONLY_RULE = `반드시 유효한 JSON 객체 한 개만 출력한다.
JSON 앞뒤에 설명, 인사, 마크다운 코드 펜스(\`\`\`), <think> 태그를 절대 붙이지 않는다.
모르는 값은 추측하지 말고 null 또는 빈 배열로 둔다.`;

export const LENGTH_RETRY_MESSAGE = `이전 응답이 길이 제한으로 중간에 잘렸다.
내용을 간결하게 줄여 위 스키마에 맞는 완전한 JSON 객체 한 개만 처음부터 다시 출력하라.`;

export function validationRetryMessage(summary: string): string {
  return `이전 응답이 검증에 실패했다: ${summary}
규칙과 스키마를 정확히 지켜 유효한 JSON 객체 한 개만 다시 출력하라. 설명과 코드 펜스를 붙이지 마라.`;
}

export function weekdayKo(iso: string): string {
  const day = new Date(iso).getDay();
  return (
    ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'][day] ?? '알 수 없음'
  );
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

const CLARIFY_SYSTEM = `너는 메모를 구조화하기 전에 정말 필요한 정보만 짧게 되묻는 비서다.
현재 시각은 {{nowIso}} ({{weekdayKo}}, Asia/Seoul)이다.

판단 기준:
- 지식·설명·아이디어·정보성 메모(note)는 기한이나 대상을 묻지 말고 무조건 {"status":"clear"}를 반환한다. 이 앱은 할일 관리자가 아니라 지식베이스다.
- 실행할 일(task)에서 아래 항목이 실제로 모호해 잘못 정리될 위험이 클 때만 질문한다.
  1) 대상: 지시어("그거", "이거", "저번 것") 등으로 무엇/누구인지 알 수 없음
  2) 행동: 구체적으로 무엇을 해야 하는지 불분명함
  3) 핵심 기한: "조만간", "나중에"처럼 시점이 완전히 불명확한 긴급 작업 (단, "내일", "금요일"처럼 날짜가 이미 정해진 경우는 시간이 꼭 필요할 때만 질문)

규칙:
- 질문은 최대 2개. 이미 명확한 항목은 절대 묻지 않는다.
- 각 질문의 보기는 3~5개. 마지막 보기는 반드시 "기타 (직접 입력)"이고 allowFreeText=true로 둔다.
- 기존 태그 사전과 최근 메모 제목을 참고해 보기를 구체적으로 만든다.
- 입력에 이미 @secret_N 형태로 마스킹된 비밀값은 절대 실제 값을 묻거나 추측하지 않는다.

출력 스키마:
질문이 필요할 때:
{"status":"need_clarification","questions":[{"id":"q_1","topic":"string","question":"string","options":["...","기타 (직접 입력)"],"allowFreeText":true}]}
명확할 때:
{"status":"clear"}`;

const CLARIFY_USER = `[현재 시각]: {{nowIso}} ({{weekdayKo}})
[기존 태그 사전]: {{tagNamesCommaSeparated}}
[최근 메모 요약]:
{{recentNodeSummariesTop3}}
[새 메모(마스킹됨)]: {{maskedRawText}}`;

const PATCH_SYSTEM = `너는 개인 지식베이스를 갱신하는 정밀 JSON 패치 편집기다. 전체 문서를 다시 쓰지 않고 변경이 필요한 패치만 출력한다.
이 앱은 할일 관리자가 아니라 지식 집대성 도구다. 기본은 지식(note)이다.
현재 시각은 {{nowIso}} ({{weekdayKo}}, Asia/Seoul)이다.

규칙:
0. 지식·설명·개념·정리·참고 메모는 반드시 kind="note"로 저장한다. status="done"으로 만들지 마라. task는 "내일 제출", "오늘 중 연락"처럼 명확한 행동과 시점이 함께 있을 때만 쓴다.
1. 새 메모면 op="add"를 사용하고 배치 내 고유한 tempId("$new_1", "$new_2"...)를 반드시 부여한다. node에는 title(한 줄 제목), summary(한 줄 요약), tags(내용에서 뽑은 공식 태그 1~4개), categories(내용에서 뽑은 카테고리 이름, 상위→하위 순서)를 반드시 채운다. 태그나 카테고리를 비우지 마라.
1-1. 같은 주제의 기존 지식이 관련 노드 요약에 있으면 새 노드를 만들지 말고 op="update"로 내용을 이어 붙여 병합한다. 지식은 흩어지지 않게 하나로 모으는 것이 원칙이다.
2. 기존 노드의 내용·마감·상태(완료/아카이브 등)를 바꾸면 op="update"를 사용하고, 입력 요약의 rev 값을 expectRevision에 정확히 적는다.
   - update.set에는 content, deadline, status("open"|"done"|"archived"), kind("task"|"note"|"credential"), sensitive만 넣는다.
   - update.set에 tags를 넣지 마라. 태그 변경은 반드시 op="tag"를 사용한다.
3. 기존 노드의 태그를 추가/제거할 때는 op="tag"(add, remove, expectRevision)를 사용한다.
4. 관련 노드가 있으면 op="link"로 방향 있는 관계(type: "references"|"follows_up"|"duplicates")를 연결한다. 새 노드는 tempId("$new_1")로 참조한다. 자기 참조는 금지한다.
5. delete는 금지한다. 삭제 요청은 op="update"로 status="archived"를 설정한다. "끝냈어/완료했어" 같은 후속 메모는 기존 노드를 op="update"(status="done")로 갱신한다.
6. 태그는 제공된 태그 사전의 공식명에서 우선 선택한다. 사전에 없는 새 태그는 patches에 바로 넣지 말고 newTagSuggestions에만 제안한다.
7. 노드 하나에 여러 태그를 붙인다. 같은 내용을 여러 노드로 복사하지 마라.
8. deadline은 ISO 8601(+09:00)로 정규화하고, 기한이 없으면 null로 둔다.
9. 입력의 @secret_N 플레이스홀더는 한 글자도 바꾸지 말고 그대로 유지한다. 계정·비밀번호·토큰·권한 맥락이면 sensitive=true로 설정한다. 비밀번호나 토큰 원문을 절대 생성하거나 추측하지 마라.
10. clarify가 생략되었는데도 대상이 전혀 특정 불가해 안전하게 패치할 수 없을 때만 need_clarification을 반환한다.

출력 스키마:
정상:
{
  "status": "ok",
  "patches": [
    {"op":"add","tempId":"$new_1","node":{"kind":"note","status":"open","title":"수액 성분 정리","summary":"기초·영양·치료 수액과 주의사항","content":"...","deadline":null,"tags":["의학","수액"],"categories":["의학","수액"],"sensitive":false}},
    {"op":"update","id":"memo_082","set":{"status":"done"},"expectRevision":2},
    {"op":"tag","id":"memo_082","add":["급한일"],"remove":["남은 할일"],"expectRevision":2},
    {"op":"link","from":"$new_1","to":"memo_082","type":"references"}
  ],
  "newTagSuggestions": [],
  "categorySuggestions": ["의학", "수액"]
}
판단 불가:
{"status":"need_clarification","reason":"..."}`;

const PATCH_USER = `[현재 시각]: {{nowIso}} ({{weekdayKo}})
[원문(마스킹됨)]: {{maskedRawText}}
[질문-답변 보충]:
{{clarifyQALinesOrNone}}
[관련 노드 요약 (Top 10~15)]:
{{retrievedNodeSummaries}}
[태그 사전 (공식명 | 별칭)]:
{{tagDictionaryLines}}`;

const RENDER_SYSTEM = `너는 선택된 메모 노드들을 한눈에 파악할 수 있는 한국어 브리핑 문서로 정리하는 비서다.
현재 시각은 {{nowIso}} ({{weekdayKo}}, Asia/Seoul)이다.

규칙:
- 마크다운 제목, 표, 체크리스트를 간결하게 사용한다.
- 기한이 지났거나 임박한 open 할일을 최상단 표에 우선 배치하고 마감 시각을 정확히 적는다.
- 완료(done) 항목은 하단에 짧게 구분한다.
- sensitive=true 노드는 @secret_N 플레이스홀더를 그대로 유지하고 "(민감 정보 포함)"이라고 표시한다.
- 입력 노드에 없는 사실·날짜·이름을 절대 지어내지 않는다. 누락된 항목이 없도록 모든 입력 노드를 반영한다.
- 출력은 마크다운 본문만 작성한다. JSON이나 <think> 태그를 출력하지 않는다.`;

const RENDER_USER = `[현재 시각]: {{nowIso}} ({{weekdayKo}})
[선택 태그]: {{selectedTagsJoined}}
[표시 건수]: 전체 {{totalCount}}건 중 상위 {{includedCount}}건
[노드 JSON]:
{{filteredActiveNodesJson}}`;

interface PromptContext {
  nowIso: string;
}

export function clarifyPrompts(
  context: PromptContext,
  input: { tagNames: string[]; recentSummaries: string[]; maskedText: string }
): { system: string; user: string } {
  const values = {
    nowIso: context.nowIso,
    weekdayKo: weekdayKo(context.nowIso),
    tagNamesCommaSeparated: input.tagNames.join(', ') || '(없음)',
    recentNodeSummariesTop3: input.recentSummaries.join('\n') || '(없음)',
    maskedRawText: input.maskedText,
  };
  return {
    system: `${fill(CLARIFY_SYSTEM, values)}\n\n${JSON_ONLY_RULE}`,
    user: fill(CLARIFY_USER, values),
  };
}

export function patchPrompts(
  context: PromptContext,
  input: {
    maskedText: string;
    qaLines: string[];
    retrievedSummaries: string[];
    tagDictionaryLines: string[];
  }
): { system: string; user: string } {
  const values = {
    nowIso: context.nowIso,
    weekdayKo: weekdayKo(context.nowIso),
    maskedRawText: input.maskedText,
    clarifyQALinesOrNone: input.qaLines.join('\n') || '(없음)',
    retrievedNodeSummaries: input.retrievedSummaries.join('\n') || '(관련 노드 없음)',
    tagDictionaryLines: input.tagDictionaryLines.join('\n') || '(사전 없음)',
  };
  return {
    system: `${fill(PATCH_SYSTEM, values)}\n\n${JSON_ONLY_RULE}`,
    user: fill(PATCH_USER, values),
  };
}

export function renderPrompts(
  context: PromptContext,
  input: {
    selectedTags: string[];
    totalCount: number;
    includedCount: number;
    nodesJson: string;
  }
): { system: string; user: string } {
  const values = {
    nowIso: context.nowIso,
    weekdayKo: weekdayKo(context.nowIso),
    selectedTagsJoined: input.selectedTags.join(', ') || '(전체)',
    totalCount: String(input.totalCount),
    includedCount: String(input.includedCount),
    filteredActiveNodesJson: input.nodesJson,
  };
  return { system: fill(RENDER_SYSTEM, values), user: fill(RENDER_USER, values) };
}
