// gateway-ui-route.test.ts - /gateway 페이지 및 키/로그/테스트 API 스모크 테스트
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { authHeader } from './test-auth.ts';

const originalFetch = globalThis.fetch;

function req(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}
const originalSupabase = { url: env.supabaseUrl, key: env.supabaseServiceKey };

describe('Gateway UI route', () => {
  beforeEach(() => {
    // 실제 Supabase를 때리지 않도록 끄고 env 폴백 경로를 검증한다.
    env.supabaseUrl = '';
    env.supabaseServiceKey = '';
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    globalThis.fetch = originalFetch;
  });

  test('GET /gateway 는 인증 없이 관리 페이지를 반환한다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('AI 게이트웨이 관리');
    expect(html).not.toContain('계정 볼트');
    expect(html).not.toContain('href="/vault"');
    expect(html).toContain('키·모델 테스트');
    expect(html).toContain('요청 로그');
    expect(html).not.toContain("{ id: 'opencode', label: 'OpenCode' }");
    expect(html).toContain('id="clearChatBtn"');
    expect(html).toContain('대화 초기화하기');
    // 마이크 녹음: 버튼·녹음 바·녹음 토글 함수가 페이지에 포함돼야 한다.
    expect(html).toContain('id="micBtn"');
    expect(html).toContain('음성 녹음하기');
    expect(html).toContain('id="recBar"');
    expect(html).toContain('function toggleMicRecording()');
    expect(html).toContain('navigator.mediaDevices.getUserMedia');
    expect(html).toContain('new MediaRecorder');
    expect(html).toContain("el('micBtn').addEventListener('click', toggleMicRecording)");
    expect(html).toContain('function clearChat()');
    expect(html).toContain('키·별칭 수정하기');
    expect(html).toContain('새 API 키 (바꿀 때만 입력해 주세요)');
    expect(html).toContain('function saveKeyEdit(id)');
    // 제공사 아코디언은 PROVIDERS 배열로 렌더링되므로 gemini도 포함돼 있어야
    // 해당 제공사 키를 UI에서 등록할 수 있다 (서버 UI_PROVIDERS와 동일 집합).
    expect(html).toContain("{ id: 'gemini', label: 'Gemini' }");
    expect(html).not.toContain("{ id: 'electronhub', label: 'ElectronHub' }");
    expect(html).not.toContain("{ id: 'cline', label: 'Cline' }");
    expect(html).not.toContain("{ id: 'naga', label: 'Naga' }");
    // 세 번째 탭(API 테스트): 엔드포인트 목록·전송·cURL 복사가 페이지에 포함돼야 한다.
    expect(html).toContain('id="tabApi"');
    expect(html).toContain('API 테스트');
    expect(html).toContain('id="paneApi"');
    expect(html).toContain("'/v1/chat/completions'");
    expect(html).toContain("'/debug/keys'");
    expect(html).toContain("'/v1/models/key-matrix'");
    // API 테스트 탭은 게이트웨이 성격의 엔드포인트만 노출한다 (주식·트렌드 계열 제외).
    expect(html).not.toContain('/v1/swing/specialists');
    expect(html).not.toContain('/v1/stock-stage/movers');
    expect(html).not.toContain('/v1/yahoo/quote-summary/:ticker');
    expect(html).toContain('function sendApiRequest()');
    expect(html).toContain('function buildApiCurl(ep)');
    expect(html).toContain('id="apiSend"');
    // 음성 합성은 모델별 음성 목록 선택기와 오디오 재생을 갖는다.
    expect(html).toContain('id="apiVoiceSelect"');
    expect(html).toContain('id="apiVoiceInput"');
    expect(html).toContain('id="voiceSelect"');
    expect(html).toContain('id="langSelect"');
    expect(html).toContain('id="apiLangSelect"');
    expect(html).toContain('function loadApiVoices(');
    expect(html).toContain("'/v1/audio/speech/models'");
    expect(html).toContain('function pcmBlobToWav(');
    // 엔드포인트를 바꾸면 이전 응답을 초기화하고, 진행 중이던 이전 요청의 늦은 응답은 버려야 한다.
    const selectFn = html.slice(
      html.indexOf('function selectApiEndpoint('),
      html.indexOf('function buildApiCurl(')
    );
    expect(selectFn).toContain('if (endpointChanged) resetApiResponse();');
    expect(html).toContain('function resetApiResponse()');
    expect(html).toContain("el('apiResponse').textContent = '응답이 여기에 표시돼요.';");
    // 응답은 JSON뿐 아니라 표로도 볼 수 있어요. data/models 배열이면 표가 기본값이에요.
    expect(html).toContain('id="apiRespViewToggle"');
    expect(html).toContain('표로 보기');
    expect(html).toContain('JSON으로 보기');
    expect(html).toContain('id="apiRespTableWrap"');
    expect(html).toContain('function renderApiResponseTable(');
    expect(html).toContain('function apiRespRows(');
    expect(html).toContain("setApiRespView(state.apiRespView === 'table' ? 'json' : 'table')");
    const sendFn = html.slice(
      html.indexOf('function sendApiRequest()'),
      html.indexOf('function setTab(')
    );
    expect(sendFn).toContain('reqSeq !== state.apiRequestSeq');
    expect(html).toContain('function copyKey(key, btn)');
    expect(html).toContain('data-copy-key-provider');
    expect(html).toContain('data-context-copy');
    expect(html).toContain('키 복사하기');
    // 키는 화면에 펼치지 않는다: 목록은 별칭만(없으면 마스킹), 상세는 마스킹만 보여준다.
    // 목록 응답에는 키 원문이 실리지 않고, 복사 버튼이 단건 공개 API(/reveal)로 받아온다.
    expect(html).not.toContain('displayKey');
    expect(html).not.toContain('key-full');
    expect(html).not.toContain('key.apiKey');
    expect(html).toContain('function maskedKey(key)');
    expect(html).toContain("/gateway/keys/' + encodeURIComponent(key.id) + '/reveal'");
    const renderProvidersFn = html.slice(
      html.indexOf('function renderProviders()'),
      html.indexOf('function findKey(')
    );
    expect(renderProvidersFn).toContain('key.alias || maskedKey(key)');
    expect(renderProvidersFn).not.toContain('key.apiKey');
    // 키 추가 폼은 제공자 헤더의 + 버튼으로 열고, 키 목록 위쪽(헤더 바로 아래)에 나타난다.
    expect(renderProvidersFn).toContain('data-add-toggle');
    expect(renderProvidersFn).toContain('addingProvider');
    expect(renderProvidersFn.indexOf('add-form')).toBeLessThan(
      renderProvidersFn.indexOf('keys.forEach')
    );
    expect(renderProvidersFn).toContain("adding ? ' show' : ''");
    // 제공자가 늘어 헤더 행을 얇게 유지해 펼친 키 목록이 차지하는 높이를 확보한다.
    expect(html).toContain(
      '.acc-head{display:flex;align-items:center;gap:6px;padding:4px 8px 4px 14px'
    );
    expect(html).toContain('.add-form.show{display:flex}');
    const renderContextFn = html.slice(
      html.indexOf('function renderContext()'),
      html.indexOf('function currentModel()')
    );
    expect(renderContextFn).toContain('maskedKey(key)');
    expect(renderContextFn).not.toContain('key.apiKey');
    expect(renderContextFn).toContain('data-context-copy');
    const copyKeyFn = html.slice(
      html.indexOf('function copyKey(key, btn)'),
      html.indexOf('function focusEditInput(')
    );
    expect(copyKeyFn).toContain('copyTextToClipboard(res.apiKey)');
    expect(copyKeyFn).not.toContain('key.apiKey');
    // 이모지/문자 기호 대신 Lucide 인라인 SVG 아이콘을 쓴다.
    expect(html).not.toContain('💬');
    expect(html).not.toContain('✎');
    expect(html).not.toContain('✕');
    expect(html).toContain('M7.9 20A9 9 0 1 0 4 16.1L2 22Z');
    // 모바일에서는 긴 라벨 버튼을 아이콘만으로 보여준다.
    expect(html).toContain('icon-responsive');
    expect(html).toContain('.icon-responsive .btn-label');
    // 모바일에서는 열린 아코디언이 압축돼 다음 섹션과 겹치지 않도록 사이드바 자체가 스크롤되고
    // 시크릿 입력은 헤더 자물쇠 버튼으로 열고 닫되 열었을 때 전체 너비를 쓴다.
    expect(html).toContain('aside.side{width:100%;max-height:38dvh;overflow-y:auto');
    expect(html).toContain('.acc-item.open{flex:none}');
    expect(html).toContain('.secret{flex:1 1 100%;');
    expect(html).toContain('header.top:not(.secret-open) .secret{display:none}');
    expect(html).toContain('header.top{flex-wrap:wrap;height:auto');
    expect(html).toContain('id="secretToggleBtn"');
    expect(html).toContain('function setSecretBarOpen(');
    expect(html).toContain('function syncSecretToggleState()');
    // 시크릿이 틀려 키 조회가 실패해도 사이드바를 그리고 실패 사실을 안내해야 한다.
    expect(html).toContain('state.keysLoadFailed = true');
    expect(html).toContain('시크릿이 맞지 않거나 키 목록을 불러오지 못했어요');
    expect(html).toContain('loadKeys().then(function (ok) {');
    // 뷰포트 최대 배율을 1로 고정해 포커스 자동 확대를 막고 모바일 입력 글자는 작게 쓴다.
    expect(html).toContain('maximum-scale=1, user-scalable=no');
    expect(html).toContain('.key-edit .input{font-size:14px;height:38px}');
    expect(html).toContain('.composer-input{font-size:14px;height:auto;min-height:36px');
    expect(html).toContain('.api-body{font-size:13px;height:auto;min-height:110px');
    expect(html).toContain(
      '.key-bar,.api-bar,#modelPickerBtn{height:38px;font-size:13.5px;font-weight:600'
    );
    // 모바일 모델 선택은 검색 가능한 바텀시트를 쓰고, 키 선택 시 목록을 접으며,
    // 긴 키 텍스트는 숨기고 메타 배지는 한 줄 가로 스크롤로 접는다.
    expect(html).toContain('id="modelPickerBtn"');
    expect(html).toContain('id="modelSheet"');
    expect(html).toContain('function pickModel(');
    expect(html).toContain('function renderModelSheetList(');
    // 모델 유형(출력 모달리티)이 2개 이상일 때만 검색창 아래에 유형별 탭을 띄운다.
    expect(html).toContain('id="modelTypeTabs"');
    expect(html).toContain('role="tablist" aria-label="모델 유형" hidden');
    expect(html).toContain('function renderModelTypeTabs(');
    expect(html).toContain('function modelOutputType(');
    expect(html).toContain('modelTypeFilter');
    expect(html).toContain('data-model-type');
    expect(html.indexOf('id="modelSearch"')).toBeLessThan(html.indexOf('id="modelTypeTabs"'));
    expect(html.indexOf('id="modelTypeTabs"')).toBeLessThan(html.indexOf('id="modelList"'));
    expect(html).toContain('.model-type-tabs[hidden]');
    expect(html).toContain('.model-type-tab[aria-selected="true"]');
    const typeTabsFn = html.slice(
      html.indexOf('function renderModelTypeTabs('),
      html.indexOf('function renderModelSheetList(')
    );
    expect(typeTabsFn).toContain('if (types.length < 2)');
    expect(typeTabsFn).toContain("state.modelTypeFilter = 'all';");
    expect(typeTabsFn).toContain('data-model-type="all"');
    expect(typeTabsFn).toContain('aria-selected');
    const sheetListFn = html.slice(
      html.indexOf('function renderModelSheetList('),
      html.indexOf('function openModelSheet()')
    );
    expect(sheetListFn).toContain('renderModelTypeTabs(list);');
    expect(sheetListFn).toContain('modelOutputType(m) !== typeFilter');
    // AA 지능 지표는 선택박스 옵션·닫힌 라벨·모바일 시트 목록에 함께 표시하고,
    // 목록에서는 파란 배지·접두사 별표로 눈에 띄게 강조한다.
    expect(html).toContain('function intelligenceValue(m)');
    expect(html).toContain('function intelligencePrefix(m)');
    expect(html).toContain('function intelligenceBadge(m)');
    expect(html).toContain("'★ AA ' + v + ' · '");
    expect(html).toContain('badge blue aa-badge');
    expect(html).toContain('.badge.aa-badge{');
    expect(html).toContain('.model-item .aa-badge{margin-left:auto}');
    const renderModelsFn = html.slice(
      html.indexOf('function renderModels()'),
      html.indexOf('function syncModelPickerLabel()')
    );
    expect(renderModelsFn).toContain('intelligencePrefix(m)');
    const pickerLabelFn = html.slice(
      html.indexOf('function syncModelPickerLabel()'),
      html.indexOf('function pickModel(')
    );
    expect(pickerLabelFn).toContain('label.innerHTML');
    expect(pickerLabelFn).toContain('intelligenceBadge(m)');
    expect(sheetListFn).toContain('intelligenceBadge(m)');
    // 목록은 AA 지능 내림차순으로 정렬하고 지표 없는 모델은 뒤로 보낸다.
    expect(html).toContain('function sortModelsByIntelligence(list)');
    const sortFn = html.slice(
      html.indexOf('function sortModelsByIntelligence(list)'),
      html.indexOf('function renderModels()')
    );
    expect(sortFn).toContain('if (ai == null) return 1;');
    expect(sortFn).toContain('if (ai !== bi) return bi - ai;');
    const loadModelsFn = html.slice(
      html.indexOf('function loadModels(forceRefresh)'),
      html.indexOf('function addKey(')
    );
    expect(loadModelsFn).toContain('sortModelsByIntelligence(res.models || [])');
    // 지원하지 않는 제공사가 선택돼 있어도 모델 조회 오류 토스트를 띄우지 않는다.
    expect(loadModelsFn).toContain(
      'PROVIDERS.some(function (p) { return p.id === key.provider; })'
    );
    // 모델 선택 시트는 검색창에 자동 포커스하지 않는다. 모바일에서 키보드가 딸려 올라와
    // 목록이 가려지므로, 검색이 필요할 때만 사용자가 직접 입력창을 탭해 포커스한다.
    const openSheetFn = html.slice(
      html.indexOf('function openModelSheet()'),
      html.indexOf('function closeModelSheet()')
    );
    expect(openSheetFn).toContain("el('modelSheet').classList.add('open')");
    expect(openSheetFn).toContain("state.modelTypeFilter = 'all';");
    expect(openSheetFn).not.toContain('.focus()');
    // 시트를 닫으면 검색창 포커스를 풀어 키보드를 내린다.
    const closeSheetFn = html.slice(
      html.indexOf('function closeModelSheet()'),
      html.indexOf('function syncKeyPickerLabel(')
    );
    expect(closeSheetFn).toContain('.blur()');
    // 모델을 바꾸면 이전 모델과의 대화가 새 모델로 이어지지 않도록 자동 초기화해야 한다.
    // 비워진 화면이 곧바로 보이므로 별도 토스트는 띄우지 않는다.
    const pickFn = html.slice(
      html.indexOf('function pickModel('),
      html.indexOf('function renderModelSheetList(')
    );
    expect(pickFn).toContain('var modelChanged = nextId !== state.modelId;');
    expect(pickFn).toContain('if (modelChanged && hasChatHistory()) resetChat();');
    expect(pickFn).not.toContain('confirm(');
    expect(pickFn).not.toContain('대화를 초기화했어요');
    expect(html).toContain('function resetChat()');
    expect(html).not.toContain("toast('모델을 바꿔서 대화를 초기화했어요')");
    expect(html).not.toContain("toast('키를 바꿔서 대화를 초기화했어요')");
    // 키를 바꿔 모델이 새로 골라지는 경우도 같은 방식으로 초기화해야 한다.
    const selectKeyFn = html.slice(
      html.indexOf('function selectKey('),
      html.indexOf('function renderContext()')
    );
    expect(selectKeyFn).toContain('if (keyChanged && hasChatHistory())');
    expect(selectKeyFn).toContain('resetChat();');
    expect(selectKeyFn).not.toContain('confirm(');
    // 전송 중이거나 녹음 중에는 초기화할 수 없어 모델·키 변경을 막아야 한다.
    expect(pickFn).toContain('if (modelChanged && state.sending)');
    expect(pickFn).toContain('if (modelChanged && micRec)');
    expect(selectKeyFn).toContain('if (keyChanged && state.sending)');
    expect(selectKeyFn).toContain('if (keyChanged && micRec)');
    const resetFn = html.slice(
      html.indexOf('function resetChat()'),
      html.indexOf('function clearChat()')
    );
    expect(resetFn).toContain('state.messages = [];');
    expect(resetFn).toContain('state.attachments = [];');
    const clearFn = html.slice(
      html.indexOf('function clearChat()'),
      html.indexOf('function buildUserContent(')
    );
    expect(clearFn).toContain("if (!confirm('지금까지의 대화를 모두 지울까요?')) return;");
    expect(clearFn).toContain('resetChat();');
    expect(html).toContain('state.openProviders = {};');
    expect(html).toContain('state.addingProvider = null;');
    expect(html).toContain('.context-line .ctx-key{display:none !important}');
    expect(html).toContain('.meta-row{flex-wrap:nowrap;overflow-x:auto');
    // 모바일에서는 키 목록을 바텀시트로 열고, 메타 보조 배지는 숨긴다.
    expect(html).toContain('id="keyPickerBtn"');
    expect(html).toContain('aside.side.sheet-open');
    expect(html).toContain('function openKeySheet(');
    expect(html).toContain('function syncKeyPickerLabel(');
    expect(html).toContain('.meta-row .meta-extra{display:none}');
    // API 테스트 탭도 모바일에서는 엔드포인트 목록을 바텀시트로 열고 본문 높이를 rows로 쓴다.
    expect(html).toContain('id="apiPickerBtn"');
    expect(html).toContain('.api-list.sheet-open');
    expect(html).toContain('function openApiSheet(');
    expect(html).toContain('.api-body{width:100%;height:auto');
    // 모바일 대화 공간 확보: 세부 옵션·GPU 잔여량·키 상세는 바텀시트로 분리하고 한 줄 요약 바로 표시한다.
    expect(html).toContain('id="headDetails"');
    expect(html).toContain('id="optionsSheetBtn"');
    expect(html).toContain('id="optionsSheetClose"');
    expect(html).toContain('id="mobileSummaryBar"');
    expect(html).toContain('id="modelSheetRefresh"');
    expect(html).toContain('.head-details.sheet-open');
    expect(html).toContain('function openOptionsSheet()');
    expect(html).toContain('function closeOptionsSheet()');
    expect(html).toContain('function renderMobileSummary()');
    expect(html).toContain('function resizeChatInput()');
    expect(html).toContain('.chip-name{overflow:hidden;text-overflow:ellipsis');
    expect(html).toContain('#micBtn:disabled:not(.recording){display:none}');
    expect(html).toContain('#attachHint .hint-extra{display:none}');
    expect(html).toContain('!ev.isComposing');
    // 모바일 요청 로그 탭은 보조 필터를 기본 접어두고 활성 필터 개수를 배지로 표시한다.
    expect(html).toContain('id="logFilterToggle"');
    expect(html).toContain('id="logFilterCount"');
    expect(html).toContain('function syncLogFilterBadge()');
    expect(html).toContain('.filters.filters-open .filters-extra{display:flex}');
    // 모바일 키·엔드포인트 시트도 일관된 닫기 헤더를 제공한다.
    expect(html).toContain('data-close-key-sheet="1"');
    expect(html).toContain('data-close-api-sheet="1"');
  });

  test('GET /gateway 인라인 스크립트는 문법 오류 없이 파싱된다', async () => {
    const res = await req('/gateway');
    const html = await res.text();
    const start = html.indexOf('<script>') + '<script>'.length;
    const script = html.slice(start, html.lastIndexOf('</script>'));
    // 템플릿 리터럴 안 이스케이프가 깨지면 SyntaxError로 페이지 전체 스크립트가 죽는다.
    expect(() => new Function(script)).not.toThrow();
  });

  test('GET /gateway 는 Auth 로그인 UI와 주입된 Auth 서비스 URL을 포함한다', async () => {
    const originalAuthUrl = env.authServiceUrl;
    env.authServiceUrl = 'https://auth.example.com/';
    try {
      const res = await req('/gateway');
      const html = await res.text();
      expect(html).toContain('id="authLoginBtn"');
      expect(html).toContain('Auth로 로그인');
      expect(html).toContain('id="authStatus"');
      expect(html).toContain('id="authLogoutBtn"');
      expect(html).toContain('seedtick-auth');
      expect(html).toContain("AUTH_TOKEN_STORAGE_KEY = 'gw_auth_token'");
      expect(html).toContain('var AUTH_SERVICE_URL = "https://auth.example.com/";');
      expect(html).toContain('Auth로 로그인하거나 게이트웨이 시크릿을 확인해 주세요');
      // 주입 문자열에 HTML/스크립트를 깨뜨릴 문자가 있어도 이스케이프돼야 한다.
      env.authServiceUrl = 'https://auth.example.com/"><script>alert(1)</script>';
      const escapedHtml = await (await req('/gateway')).text();
      expect(escapedHtml).not.toContain('"><script>alert(1)</script>');
      expect(escapedHtml).toContain('\\u003cscript\\u003e');
    } finally {
      env.authServiceUrl = originalAuthUrl;
    }
  });

  test('GET /gateway/keys 는 시크릿 없이 마스킹된 목록만 반환한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'key-1',
              provider: 'openrouter',
              alias: '메인 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/keys');
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      authenticated?: boolean;
      keys: Array<Record<string, unknown>>;
    };
    expect(json.authenticated).toBe(false);
    expect(json.keys).toHaveLength(1);
    expect(json.keys[0]?.apiKey).toBeFalsy();
    expect(json.keys[0]?.masked).toBe('or-t…5678');
    expect(json.keys[0]?.alias).toBe('메인 키');
    // 전체 키는 응답 어디에도 실리지 않아야 한다.
    expect(JSON.stringify(json)).not.toContain('or-test-key-12345678');
  });

  test('GET /gateway/keys 는 예전에 제거된 제공사(예: cline) 키 행을 제외한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'legacy-cline',
              provider: 'cline',
              alias: '예전 키',
              api_key: 'cline-legacy-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
            {
              id: 'key-1',
              provider: 'gemini',
              alias: '제미나이 키',
              api_key: 'gemini-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/keys');
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      keys: Array<{ id?: string; provider?: string }>;
    };
    expect(json.keys.map((key) => key.provider)).toEqual(['gemini']);
    expect(JSON.stringify(json)).not.toContain('cline');
  });

  test('GET /gateway/keys 는 틀린 시크릿을 보내면 401을 반환한다', async () => {
    const res = await req('/gateway/keys', {
      headers: { authorization: 'Bearer definitely-wrong' },
    });
    expect(res.status).toBe(401);
  });

  test('POST /gateway/keys 와 POST /gateway/test 는 시크릿 없이 401을 반환한다', async () => {
    const keysRes = await req('/gateway/keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'openrouter', apiKey: 'or-test-key-12345678' }),
    });
    expect(keysRes.status).toBe(401);

    const testRes = await req('/gateway/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        model: 'some/model',
        messages: [{ role: 'user', content: '안녕' }],
      }),
    });
    expect(testRes.status).toBe(401);
  });

  test('GET /gateway/models 와 GET /gateway/logs 는 시크릿 없이 읽을 수 있다', async () => {
    // 잘못된 제공자는 인증을 통과한 뒤에만 400이 나오므로, 401이 아닌 것 자체가 공개 읽기를 증명한다.
    const modelsRes = await req('/gateway/models?provider=unknown');
    expect(modelsRes.status).toBe(400);

    const logsRes = await req('/gateway/logs?limit=5');
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as { source?: string };
    expect(logsJson.source).toBe('memory');
  });

  test('GET /gateway/keys 는 DB 미설정 시 env 키를 노출하지 않고 빈 목록을 반환한다', async () => {
    // 서버 환경변수에 키가 있어도 목록에 절대 실리지 않는다 (DB 전용 모드).
    const sentinel = 'or-env-secret-must-not-leak';
    const envKey = 'OPENROUTER_API_KEY';
    const original = process.env[envKey];
    process.env[envKey] = sentinel;
    try {
      const res = await req('/gateway/keys', { headers: authHeader() });
      expect(res.status).toBe(200);
      const json = (await res.json()) as { keys?: Array<Record<string, unknown>> };
      expect(json.keys).toEqual([]);
      expect(JSON.stringify(json)).not.toContain(sentinel);
    } finally {
      if (original === undefined) delete process.env[envKey];
      else process.env[envKey] = original;
    }
  });

  test('GET /gateway/keys 는 인증된 호출에도 키 원문은 싣지 않고 마스킹만 반환하며 PATCH로 별칭을 바꾼다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const patchBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys') && (init?.method ?? 'GET') === 'PATCH') {
        patchBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify([{ id: 'key-1' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'key-1',
              provider: 'openrouter',
              alias: '메인 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const listRes = await req('/gateway/keys', { headers: authHeader() });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      authenticated?: boolean;
      keys: Array<Record<string, unknown>>;
    };
    expect(listJson.authenticated).toBe(true);
    expect(listJson.keys).toHaveLength(1);
    // 게이트웨이 시크릿을 가진 호출에도 키 원문은 절대 목록 응답에 실리지 않는다.
    expect(listJson.keys[0]?.apiKey).toBeUndefined();
    expect(JSON.stringify(listJson)).not.toContain('or-test-key-12345678');
    expect(listJson.keys[0]?.masked).toBe('or-t…5678');
    expect(listJson.keys[0]?.alias).toBe('메인 키');

    const patchRes = await req('/gateway/keys/key-1', {
      method: 'PATCH',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ alias: '새 별칭' }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { alias?: string };
    expect(patchJson.alias).toBe('새 별칭');
    expect(patchBodies).toHaveLength(1);
    expect(patchBodies[0]?.alias).toBe('새 별칭');
  });

  test('POST /gateway/keys/:id/reveal 은 시크릿 없이 401을 반환한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const res = await req('/gateway/keys/key-1/reveal', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  test('POST /gateway/keys/:id/reveal 은 인증된 호출에 해당 키 한 개만 no-store로 반환한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'key-1',
              provider: 'openrouter',
              alias: '메인 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
            {
              id: 'key-2',
              provider: 'gemini',
              alias: '제미나이 키',
              api_key: 'gemini-other-key-99999999',
              key_hash: '99999999',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/keys/key-1/reveal', {
      method: 'POST',
      headers: authHeader(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as {
      id?: string;
      apiKey?: string;
      masked?: string;
    };
    expect(json.id).toBe('key-1');
    expect(json.apiKey).toBe('or-test-key-12345678');
    expect(json.masked).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain('gemini-other-key-99999999');

    const missingRes = await req('/gateway/keys/no-such-id/reveal', {
      method: 'POST',
      headers: authHeader(),
    });
    expect(missingRes.status).toBe(404);
  });

  test('POST /gateway/keys/:id/reveal 은 Supabase 미설정 시 503을 반환한다', async () => {
    const res = await req('/gateway/keys/key-1/reveal', {
      method: 'POST',
      headers: authHeader(),
    });
    expect(res.status).toBe(503);
  });

  test('PATCH /gateway/keys/:id 는 새 키값과 해시를 저장하고 별칭을 건드리지 않는다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const patchBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys') && (init?.method ?? 'GET') === 'PATCH') {
        patchBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify([
            { id: 'key-1', alias: '메인 키', api_key: 'or-new-key-87654321', key_hash: '87654321' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'key-1',
              provider: 'openrouter',
              alias: '메인 키',
              api_key: 'or_old_key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const patchRes = await req('/gateway/keys/key-1', {
      method: 'PATCH',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'or-new-key-87654321' }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { alias?: string; masked?: string; hash?: string };
    expect(patchJson.alias).toBe('메인 키');
    expect(patchJson.hash).toBe('87654321');
    expect(patchJson.masked).toBe('or-n…4321');
    expect(patchBodies).toHaveLength(1);
    expect(patchBodies[0]?.api_key).toBe('or-new-key-87654321');
    expect(patchBodies[0]?.key_hash).toBe('87654321');
    expect(patchBodies[0]).not.toHaveProperty('alias');

    const shortRes = await req('/gateway/keys/key-1', {
      method: 'PATCH',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'short' }),
    });
    expect(shortRes.status).toBe(400);
    expect(patchBodies).toHaveLength(1);

    const emptyRes = await req('/gateway/keys/key-1', {
      method: 'PATCH',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(emptyRes.status).toBe(400);
    expect(patchBodies).toHaveLength(1);
  });

  test('POST /gateway/keys 는 Supabase 미설정 시 503과 안내를 반환한다', async () => {
    const res = await req('/gateway/keys', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        alias: '테스트',
        apiKey: 'or-test-key-123456',
      }),
    });
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('Supabase');
  });

  test('POST /gateway/test 는 잘못된 입력에 400을 반환한다', async () => {
    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'unknown-provider', model: '', messages: [] }),
    });
    expect(res.status).toBe(400);
  });

  test('POST /gateway/test 는 무료 모델 가드레일을 피하려고 zdr/data_collection을 명시한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const upstreamBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000001',
              provider: 'openrouter',
              alias: '테스트 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('openrouter.ai')) {
        upstreamBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-test',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' },
            ],
            usage: {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyHash: '12345678',
        model: 'meta/muse-ember-1.1:free',
        messages: [{ role: 'user', content: '안녕' }],
      }),
    });

    expect(res.status).toBe(200);
    expect(upstreamBodies).toHaveLength(1);
    expect(upstreamBodies[0]?.zdr).toBe(false);
    expect(upstreamBodies[0]?.data_collection).toBe('allow');
  });

  test('POST /gateway/test 전사는 codecs 파라미터가 붙은 오디오 dataURL도 받는다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const upstreamBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000002',
              provider: 'gemini',
              alias: 'Gemini 키',
              api_key: 'gem-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        upstreamBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '안녕하세요' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'gemini',
        keyHash: '12345678',
        model: 'gemini-transcribe-1',
        messages: [{ role: 'user', content: '(첨부 파일)' }],
        transcriptionOutput: true,
        audio: {
          dataUrl: 'data:audio/webm;codecs=opus;base64,QUJD',
          format: 'webm',
          name: '음성 녹음 0:03.webm',
        },
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { content?: string };
    expect(json.content).toBe('안녕하세요');
    expect(upstreamBodies).toHaveLength(1);
    const contents = upstreamBodies[0]?.contents as Array<Record<string, unknown>>;
    const parts = contents[0]?.parts as Array<Record<string, unknown>>;
    expect(parts[1]).toEqual({ inlineData: { mimeType: 'audio/webm', data: 'QUJD' } });
  });

  test('POST /gateway/test 전사는 OpenRouter 402를 크레딧 안내 문구로 바꾼다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000003',
              provider: 'openrouter',
              alias: 'OpenRouter 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('openrouter.ai/api/v1/audio/transcriptions')) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'This request requires at least $0.50 in balance for audio. To increase, visit https://openrouter.ai/settings/credits and upgrade to a paid account',
              code: 402,
              metadata: { limit_source: 'openrouter_credits' },
            },
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyHash: '12345678',
        model: 'fish-audio/transcribe-2-pro:free',
        messages: [{ role: 'user', content: '(첨부 파일)' }],
        transcriptionOutput: true,
        audio: {
          dataUrl: 'data:audio/mp4;base64,QUJD',
          format: 'mp4',
          name: '음성 녹음 0:03.mp4',
        },
      }),
    });

    expect(res.status).toBe(502);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('최소 $0.50');
    expect(json.error?.message).toContain('https://openrouter.ai/settings/credits');
    expect(json.error?.message).not.toContain('limit_source');
  });

  test('POST /gateway/test 음성 모델을 Kilo 키로 보내면 채팅으로 새지 않고 안내한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const upstreamUrls: string[] = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000004',
              provider: 'kilo',
              alias: 'Kilo 키',
              api_key: 'kilo-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      upstreamUrls.push(url);
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'kilo',
        keyHash: '12345678',
        model: 'fish-audio/s2.1-pro-free:free',
        messages: [{ role: 'user', content: '안녕' }],
        speechOutput: true,
      }),
    });

    expect(res.status).toBe(400);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('OpenRouter, OrcaRouter, Vaaya 또는 Gemini 키');
    expect(upstreamUrls.some((url) => url.includes('kilo.ai'))).toBe(false);
  });

  test('POST /gateway/test 음성 합성 OpenRouter 402를 크레딧 안내 문구로 바꾼다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000005',
              provider: 'openrouter',
              alias: 'OpenRouter 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('openrouter.ai/api/v1/audio/speech')) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'This request requires at least $0.50 in balance for audio. To increase, visit https://openrouter.ai/settings/credits and upgrade to a paid account',
              code: 402,
              metadata: { limit_source: 'openrouter_credits' },
            },
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyHash: '12345678',
        model: 'fish-audio/s3-pro:free',
        messages: [{ role: 'user', content: '안녕하세요' }],
        speechOutput: true,
      }),
    });

    expect(res.status).toBe(502);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('최소 $0.50');
    expect(json.error?.message).toContain('https://openrouter.ai/settings/credits');
    expect(json.error?.message).not.toContain('limit_source');
  });

  test('POST /gateway/test 음성 합성은 언어를 provider option으로 전달한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let upstreamBody: Record<string, unknown> = {};
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000006',
              provider: 'openrouter',
              alias: 'OpenRouter 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('openrouter.ai/api/v1/audio/speech')) {
        upstreamBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'audio/L16' },
        });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyHash: '12345678',
        model: 'heygen/heygen-voice-1-turbo:free',
        messages: [{ role: 'user', content: '안녕하세요' }],
        speechOutput: true,
        voice: 'bram',
        language: 'ko',
      }),
    });

    expect(res.status).toBe(200);
    expect(upstreamBody.voice).toBe('bram');
    const provider = upstreamBody.provider as Record<string, unknown>;
    expect(provider.options).toEqual({ heygen: { language: 'ko' } });
  });

  test('POST /gateway/test PCM 응답을 WAV data URL로 감싸 브라우저에서 재생되게 한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-0000-0000-000000000007',
              provider: 'openrouter',
              alias: 'OpenRouter 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('openrouter.ai/api/v1/audio/speech')) {
        return new Response(new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0]), {
          status: 200,
          headers: { 'Content-Type': 'audio/L16' },
        });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyHash: '12345678',
        model: 'heygen/heygen-voice-1-turbo:free',
        messages: [{ role: 'user', content: '안녕하세요' }],
        speechOutput: true,
        voice: 'nadine',
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { audio?: string };
    expect(json.audio).toContain('data:audio/wav;base64,');
    const wav = Buffer.from(json.audio?.split(',')[1] ?? '', 'base64');
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.subarray(8, 12).toString()).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(wav.readUInt32LE(40)).toBe(8);
  });

  test('GET /gateway/models 는 제거된 opencode 제공자를 400으로 거부한다', async () => {
    const res = await req('/gateway/models?provider=opencode', { headers: authHeader() });
    expect(res.status).toBe(400);

    const badRes = await req('/gateway/models?provider=unknown', { headers: authHeader() });
    expect(badRes.status).toBe(400);
  });

  test('GET /gateway/models?provider=openrouter 는 하드코딩 이미지 폴백 없이 텍스트 모델만 반환한다', async () => {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(JSON.stringify({ data: { models: [], endpoint_perf: {} } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('openrouter.ai/api/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'test/text-model:free',
                name: 'Test Text Model (free)',
                created: 1792627200,
                context_length: 131072,
                description: 'fixture',
                architecture: {
                  modality: 'text->text',
                  input_modalities: ['text'],
                  output_modalities: ['text'],
                },
                supported_parameters: ['temperature'],
                pricing: { prompt: '0', completion: '0' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    try {
      const res = await req('/gateway/models?provider=openrouter&refresh=1', {
        headers: authHeader(),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        models: Array<{ id: string; isImageGenerationModel?: boolean }>;
      };
      expect(json.models.map((m) => m.id)).toEqual(['test/text-model:free']);
      expect(json.models.every((m) => !m.isImageGenerationModel)).toBe(true);
    } finally {
      // 픽스처로 오염된 전역 카탈로그 캐시를 비워 다른 테스트 파일에 영향을 주지 않는다.
      const cacheState = modelService as unknown as { cache: unknown; lastFetchTime: number };
      cacheState.cache = null;
      cacheState.lastFetchTime = 0;
    }
  });

  test('GET /v1/models/live 는 새 관리 UI(/gateway)로 리다이렉트한다', async () => {
    const res = await req('/v1/models/live');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/gateway');
  });

  test('GET /gateway/logs 는 Supabase 미설정 시 메모리 폴백을 반환한다', async () => {
    const res = await req('/gateway/logs?limit=5', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source?: string; logs?: unknown[] };
    expect(json.source).toBe('memory');
    expect(Array.isArray(json.logs)).toBe(true);
  });

  test('GET /gateway/logs 는 인증 실패(401)를 기본으로 숨기고 includeAuth=1 또는 provider=gateway-auth로만 보여준다', async () => {
    const { requestLogService } = await import('../src/domain/request-log/RequestLogService.ts');
    const marker = `logs-auth-filter-${Date.now()}`;
    requestLogService.record({
      ts: new Date().toISOString(),
      provider: 'gateway-auth',
      modelId: '/v1/chat/completions',
      keyHash: null,
      keyAlias: null,
      status: 'failure',
      httpStatus: 401,
      category: 'unauthorized',
      latencyMs: null,
      source: 'auth',
      detail: 'Authorization header missing or invalid',
    });
    requestLogService.record({
      ts: new Date().toISOString(),
      provider: 'openrouter',
      modelId: marker,
      keyHash: 'abcd1234',
      keyAlias: null,
      status: 'failure',
      httpStatus: 400,
      category: 'unknown',
      latencyMs: 12,
      source: 'chat-stream',
      detail: 'not a valid model ID',
    });

    type LogsJson = { logs: Array<{ provider: string; model_id: string }> };
    const list = async (query: string) => {
      const res = await req(`/gateway/logs?limit=500${query}`, { headers: authHeader() });
      expect(res.status).toBe(200);
      return (await res.json()) as LogsJson;
    };

    // 기본 목록: 실제 업스트림 실패는 보이지만 gateway-auth 401은 섞이지 않는다.
    const defaultLogs = (await list('')).logs;
    expect(defaultLogs.some((log) => log.model_id === marker)).toBe(true);
    expect(defaultLogs.some((log) => log.provider === 'gateway-auth')).toBe(false);

    // includeAuth=1이면 인증 실패도 함께 보여준다.
    const withAuth = (await list('&includeAuth=1')).logs;
    expect(withAuth.some((log) => log.provider === 'gateway-auth')).toBe(true);
    expect(withAuth.some((log) => log.model_id === marker)).toBe(true);

    // provider=gateway-auth를 명시하면 인증 실패만 조회한다.
    const onlyAuth = (await list('&provider=gateway-auth')).logs;
    expect(onlyAuth.length).toBeGreaterThan(0);
    expect(onlyAuth.every((log) => log.provider === 'gateway-auth')).toBe(true);
  });

  test('GET /gateway/logs Supabase 조회는 기본적으로 gateway-auth를 제외한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const urls: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/rest/v1/gateway_request_logs')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    await req('/gateway/logs?limit=5', { headers: authHeader() });
    expect(urls[0]).toContain('gateway_request_logs');
    expect(urls[0]).toContain('provider=neq.gateway-auth');

    urls.length = 0;
    await req('/gateway/logs?limit=5&includeAuth=1', { headers: authHeader() });
    expect(urls[0]).toContain('gateway_request_logs');
    expect(urls[0]).not.toContain('neq.gateway-auth');

    urls.length = 0;
    await req('/gateway/logs?limit=5&provider=gateway-auth', { headers: authHeader() });
    expect(urls[0]).toContain('provider=eq.gateway-auth');
  });
});
