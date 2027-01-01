// vault-ui.ts - 계정 볼트 관리 페이지(/vault) + 계정/비밀값/프로젝트 API
// 페이지는 공개(/vault 정확 일치만 인증 우회), 데이터 API는 Vault 전용 시크릿을 요구한다.
// 비밀값(비밀번호·키·토큰)은 목록에서 절대 펼치지 않는다: 목록은 마스킹만 반환하고
// 전체 값은 복사 버튼이 인증된 reveal 엔드포인트를 호출할 때만 가져온다.

import { Elysia, t } from 'elysia';
import { env } from '../config/env.ts';
import { type VaultResult, vaultService } from '../domain/vault/VaultService.ts';

function respond<T>(set: { status?: number | string }, result: VaultResult<T>) {
  set.status = result.status;
  return result.ok ? result.data : { error: { message: result.message } };
}

export const vaultUiRoute = new Elysia()
  .get(
    '/vault',
    () =>
      new Response(renderVaultPage(), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
      })
  )
  .get('/vault/state', async ({ set }) => respond(set, await vaultService.getState()))
  .post(
    '/vault/accounts',
    async ({ body, set }) => respond(set, await vaultService.createAccount(body)),
    { body: t.Object({ service: t.String(), alias: t.String() }) }
  )
  .patch(
    '/vault/accounts/:id',
    async ({ params, body, set }) =>
      respond(set, await vaultService.updateAccount(params.id, body)),
    {
      body: t.Object({
        alias: t.Optional(t.String()),
        loginId: t.Optional(t.String()),
        loginUrl: t.Optional(t.String()),
        note: t.Optional(t.String()),
      }),
    }
  )
  .delete('/vault/accounts/:id', async ({ params, set }) =>
    respond(set, await vaultService.deleteAccount(params.id))
  )
  .post(
    '/vault/secrets',
    async ({ body, set }) => respond(set, await vaultService.createSecret(body)),
    {
      body: t.Object({
        accountId: t.String(),
        kind: t.Optional(t.String()),
        label: t.String(),
        value: t.String(),
      }),
    }
  )
  .patch(
    '/vault/secrets/:id',
    async ({ params, body, set }) => respond(set, await vaultService.updateSecret(params.id, body)),
    {
      body: t.Object({
        label: t.Optional(t.String()),
        kind: t.Optional(t.String()),
        value: t.Optional(t.String()),
      }),
    }
  )
  .delete('/vault/secrets/:id', async ({ params, set }) =>
    respond(set, await vaultService.deleteSecret(params.id))
  )
  .get('/vault/secrets/:id/reveal', async ({ params, set }) =>
    respond(set, await vaultService.revealSecret(params.id))
  )
  .post(
    '/vault/projects',
    async ({ body, set }) => respond(set, await vaultService.createProject(body)),
    {
      body: t.Object({
        accountId: t.String(),
        name: t.String(),
        url: t.Optional(t.String()),
        note: t.Optional(t.String()),
      }),
    }
  )
  .patch(
    '/vault/projects/:id',
    async ({ params, body, set }) =>
      respond(set, await vaultService.updateProject(params.id, body)),
    {
      body: t.Object({
        name: t.Optional(t.String()),
        url: t.Optional(t.String()),
        note: t.Optional(t.String()),
      }),
    }
  )
  .delete('/vault/projects/:id', async ({ params, set }) =>
    respond(set, await vaultService.deleteProject(params.id))
  );

// 환경변수 문자열을 인라인 스크립트에 안전하게 넣기 위해 JSON으로 직렬화하고
// HTML/스크립트 문맥을 깨뜨릴 수 있는 문자(<, >, &, 줄바꿈 구분자)를 이스케이프한다.
function escapeJsonForScript(value: string): string {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/&/gu, '\\u0026')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
}

function renderVaultPage(): string {
  return VAULT_PAGE.replace('__AUTH_SERVICE_URL_JSON__', () =>
    escapeJsonForScript(env.authServiceUrl)
  );
}

const VAULT_PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<title>계정 볼트</title>
<style>
:root{
  --bg:#0a0a0b;
  --panel:#101012;
  --panel2:#151518;
  --hover:#1c1c20;
  --sel:#232329;
  --border:#26262b;
  --border2:#32323a;
  --text:#ececf1;
  --muted:#9a9aa3;
  --faint:#6d6d76;
  --blue:#2f6fed;
  --blue-hover:#3d7dff;
  --green:#3ecf8e;
  --red:#f2555a;
}
*{box-sizing:border-box}
*::-webkit-scrollbar{width:10px;height:10px}
*::-webkit-scrollbar-thumb{background:#2e2e34;border-radius:8px;border:3px solid transparent;background-clip:padding-box}
*::-webkit-scrollbar-track{background:transparent}
html,body{height:100%}
body{margin:0;overflow:hidden;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif;font-size:14px;line-height:1.45}
.app{display:flex;flex-direction:column;height:100dvh}
header.top{height:52px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid var(--border);background:var(--panel)}
h1{font-size:14px;font-weight:650;margin:0;white-space:nowrap;letter-spacing:-0.01em}
.top .spacer{flex:1}
.top a.navlink{color:var(--muted);text-decoration:none;font-size:13px;font-weight:600;padding:6px 10px;border-radius:8px;border:1px solid var(--border);background:var(--panel2);white-space:nowrap}
.top a.navlink:hover{color:var(--text);background:var(--hover)}
.secret{display:flex;gap:8px;align-items:center}
.secret .input{width:230px}
.secret .btn[hidden],.secret .auth-status[hidden]{display:none}
.auth-status{font-size:12px;font-weight:600;color:var(--green);white-space:nowrap;max-width:170px;overflow:hidden;text-overflow:ellipsis}
input[type="password"]{letter-spacing:1px}
.input{height:36px;border-radius:8px;border:1px solid var(--border2);background:#17171a;color:var(--text);padding:0 12px;font-size:13.5px;width:100%}
.input:focus{outline:2px solid var(--blue);outline-offset:1px}
.input::placeholder{color:var(--faint)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--border2);font-size:13.5px;font-weight:600;cursor:pointer;transition:background .12s,transform .05s;background:#26262c;color:var(--text);white-space:nowrap;text-decoration:none}
.btn:hover{background:#303038}
.btn:active{transform:scale(.98)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.btn.secondary{background:#26262c}
.btn.oghost{background:transparent;color:var(--muted);border-color:transparent;height:34px;padding:0 8px}
.btn.oghost:hover{background:var(--hover);color:var(--text)}
.btn.blue{background:var(--blue);border-color:transparent;color:#fff}
.btn.blue:hover{background:var(--blue-hover)}
.btn.danger{background:transparent;color:#ff8f94;border-color:rgba(242,85,90,.45)}
.btn.danger:hover{background:rgba(242,85,90,.1)}
.btn svg{flex-shrink:0}
.btn.icon{width:36px;padding:0;flex-shrink:0}
.btn.small{height:30px;padding:0 12px;font-size:12.5px}
select.input{appearance:none;padding-right:36px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239a9aa3' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 12px center}
.layout{flex:1;min-height:0;display:flex}
aside.side{width:304px;flex-shrink:0;border-right:1px solid var(--border);background:var(--panel);display:flex;flex-direction:column;overflow:hidden}
main.main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--bg)}
.acc-item{border-bottom:1px solid var(--border);display:flex;flex-direction:column;min-height:0;flex-shrink:0}
.acc-item.open{flex:1;min-height:0}
.acc-head{width:100%;display:flex;align-items:center;gap:8px;padding:10px 14px;background:none;border:none;cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);text-align:left;flex-shrink:0}
.acc-head:hover{color:var(--text);background:var(--hover)}
.acc-head .chev{margin-left:auto;transition:transform .18s;color:var(--faint)}
.acc-item.open .chev{transform:rotate(180deg)}
.acc-panel{display:none}
.acc-item.open .acc-panel{display:block;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 8px 8px}
.badge{display:inline-flex;align-items:center;border-radius:999px;border:1px solid var(--border2);padding:1px 8px;font-size:11.5px;font-weight:600;line-height:1.6;white-space:nowrap;color:var(--muted)}
.badge.secondary{background:var(--sel);color:var(--text);border-color:transparent}
.badge.blue{border-color:rgba(110,168,255,.45);color:#6ea8ff;background:rgba(47,111,237,.13)}
.badge.green{border-color:rgba(62,207,142,.4);color:var(--green);background:rgba(47,191,113,.1)}
.key-row-wrap{display:flex;align-items:center;gap:2px;min-width:0}
.key-row{display:flex;align-items:center;gap:8px;flex:1;min-width:0;width:auto;padding:6px 9px;border-radius:7px;border:1px solid transparent;background:none;cursor:pointer;text-align:left;color:var(--text);min-height:34px}
.key-row:hover{background:var(--hover)}
.key-row.sel{background:var(--sel);border-color:var(--border2)}
.key-action{width:28px;height:28px;padding:0;flex-shrink:0;font-size:12.5px}
.key-action svg{display:block}
.key-action.copied{color:var(--green)}
.key-alias{font-size:13px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.35;flex:1;min-width:0}
.key-sub{font-size:11.5px;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.35}
.dot{width:7px;height:7px;border-radius:999px;flex-shrink:0;background:#4a4a52}
.dot.ok{background:var(--green)}
.add-form{display:none;border-top:1px dashed var(--border);padding:10px 14px 14px;flex-direction:column;gap:8px;flex-shrink:0}
.acc-item.open .add-form{display:flex}
.empty{color:var(--faint);font-size:13px;padding:14px 10px;text-align:center}
.hint{font-size:12px;color:var(--faint)}
.detail{flex:1;min-height:0;overflow-y:auto;padding:18px 20px 28px}
.detail-inner{max-width:880px;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.card{border:1px solid var(--border);background:var(--panel);border-radius:12px;padding:16px}
.card h2{font-size:13px;font-weight:700;letter-spacing:.03em;margin:0 0 4px}
.card .desc{font-size:12.5px;color:var(--muted);margin-bottom:12px}
.field{margin-bottom:10px}
.field label{display:block;font-size:12px;font-weight:600;color:var(--faint);margin-bottom:5px}
.form-row{display:flex;gap:8px;align-items:center}
.form-row .input{flex:1;min-width:0}
.secret-generate-btn{height:36px}
.form-col{display:flex;flex-direction:column;gap:8px}
.row-item{display:flex;align-items:center;gap:8px;padding:9px 10px;border:1px solid var(--border);border-radius:9px;background:var(--panel2);margin-bottom:8px;min-width:0}
.row-item .grow{flex:1;min-width:0}
.row-item .strong{font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row-item .mono{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row-item a.proj-url{color:#6ea8ff;text-decoration:none;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
.row-item a.proj-url:hover{text-decoration:underline}
.edit-box{margin:0 0 8px;padding:10px;border:1px solid var(--border2);border-radius:10px;background:var(--panel2);display:flex;flex-direction:column;gap:8px}
.edit-box .input{height:32px;font-size:13px}
.edit-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.overview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.ov-card{border:1px solid var(--border);background:var(--panel);border-radius:12px;padding:14px;text-align:left;cursor:pointer;color:var(--text);width:100%}
.ov-card:hover{background:var(--hover)}
.ov-card .t{font-weight:700;font-size:14px;display:flex;align-items:center;gap:8px}
.ov-card .d{color:var(--muted);font-size:12.5px;margin-top:4px}
.ov-card .c{color:var(--faint);font-size:12.5px;margin-top:8px}
.acc-bar{display:none}
.acc-scrim{display:none}
.toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(16px);background:#ececf1;color:#141416;border:1px solid #3a3a41;padding:11px 18px;border-radius:999px;font-size:13.5px;font-weight:600;opacity:0;pointer-events:none;transition:all .2s;z-index:99;max-width:90vw;text-align:center;box-shadow:0 10px 32px rgba(0,0,0,.5)}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.toast.err{background:#3d1618;border-color:rgba(242,85,90,.5);color:#ffb3b8}
@media (max-width:900px){
  header.top{flex-wrap:wrap;height:auto;min-height:52px;padding:8px 12px;row-gap:8px;column-gap:10px}
  .top .spacer{display:none}
  .secret{flex:1 1 100%;flex-wrap:wrap}
  .secret .input{width:auto;flex:1;min-width:0}
  .secret .btn{flex-shrink:0}
  .auth-status{max-width:100%;flex:1 1 auto}
  .layout{flex-direction:column}
  aside.side{display:none}
  aside.side.sheet-open{display:flex;position:fixed;left:0;right:0;bottom:0;width:100%;max-height:72dvh;z-index:60;border-right:none;border-top:1px solid var(--border2);border-radius:16px 16px 0 0}
  .acc-scrim.show{display:block;position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:59}
  .acc-bar{display:inline-flex;width:100%;justify-content:space-between;height:42px;font-size:14.5px;font-weight:600}
  .acc-bar .cur{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
  .detail{padding:14px 12px 22px}
  .mobile-head{padding:12px 12px 0}
  .input{font-size:14px;height:40px;padding:0 14px}
  .secret-generate-btn{height:44px}
  .edit-box .input{font-size:14px}
  .icon-responsive .btn-label{display:none}
  .icon-responsive{padding:0 10px;min-width:36px}
}
</style>
</head>
<body>
<div class="app">
  <header class="top">
    <h1>계정 볼트</h1>
    <div class="spacer"></div>
    <div class="secret">
      <button id="authLoginBtn" class="btn secondary icon-responsive" type="button" aria-label="Auth로 로그인" title="Auth로 로그인"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span class="btn-label">Auth로 로그인</span></button>
      <span id="authStatus" class="auth-status" role="status" aria-live="polite" hidden></span>
      <button id="authLogoutBtn" class="btn secondary" type="button" aria-label="로그아웃" title="로그아웃" hidden>로그아웃</button>
      <input id="secretInput" class="input" type="password" placeholder="Vault 접속 시크릿" />
      <button id="secretSave" class="btn secondary icon-responsive" type="button" aria-label="저장하기" title="저장하기"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0-1 1h7"/></svg><span class="btn-label">저장하기</span></button>
    </div>
  </header>
  <section class="layout">
    <aside class="side" id="serviceList"></aside>
    <main class="main">
      <div class="mobile-head" style="flex-shrink:0">
        <button id="accPickerBtn" class="btn secondary acc-bar" type="button" aria-label="계정 선택하기"><span class="cur" id="accPickerLabel">계정을 선택해 주세요</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="m6 9 6 6 6-6"/></svg></button>
      </div>
      <div class="detail" id="detail"></div>
    </main>
  </section>
</div>
<div class="acc-scrim" id="accSheetScrim"></div>
<div id="toast" class="toast"></div>
<script>
// 서버가 AUTH_SERVICE_URL 환경변수를 안전한 JSON으로 주입한다.
var AUTH_SERVICE_URL = __AUTH_SERVICE_URL_JSON__;
var AUTH_TOKEN_STORAGE_KEY = 'vault_auth_token';
var SERVICES = [
  { id: 'supabase', label: 'Supabase', desc: 'DB·파일 서버', loginUrl: 'https://supabase.com/dashboard' },
  { id: 'vercel', label: 'Vercel', desc: '호스팅', loginUrl: 'https://vercel.com/dashboard' },
  { id: 'railway', label: 'Railway', desc: '상시 호스팅', loginUrl: 'https://railway.app/dashboard' },
  { id: 'github', label: 'GitHub', desc: '코드 저장소', loginUrl: 'https://github.com' },
  { id: 'huggingface', label: 'Hugging Face', desc: '모델·스페이스', loginUrl: 'https://huggingface.co' },
  { id: 'cloudflare', label: 'Cloudflare', desc: '도메인·엣지', loginUrl: 'https://dash.cloudflare.com' },
  { id: 'fly', label: 'Fly.io', desc: '호스팅', loginUrl: 'https://fly.io/apps' },
  { id: 'render', label: 'Render', desc: '호스팅', loginUrl: 'https://dashboard.render.com' },
  { id: 'other', label: '기타', desc: '직접 입력', loginUrl: '' }
];
var KIND_LABELS = { password: '비밀번호', api_key: 'API 키', token: '토큰', secret_key: '시크릿 키', service_role: '서비스 롤 키', other: '기타' };
var COPY_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
var CHECK_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
var PENCIL_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>';
var X_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
var TRASH_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
var PLUS_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
var EXTERNAL_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';
var state = {
  secret: sessionStorage.getItem('vault_access_secret') || '',
  authToken: sessionStorage.getItem('vault_auth_token') || '',
  accounts: [],
  secrets: [],
  projects: [],
  selectedAccountId: null,
  openServices: { supabase: true },
  editingSecretId: null,
  editingProjectId: null,
  loaded: false,
  loadFailed: false,
  supabaseConfigured: true
};
function el(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function toast(msg, isErr) {
  var t = el('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(t._hide);
  t._hide = setTimeout(function () { t.className = 'toast'; }, 3200);
}
// 인증 헤더에 쓸 토큰: 팝업으로 받은 Auth 토큰이 있으면 우선, 없으면 기존 Vault 접속 시크릿.
function currentBearerToken() {
  return sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || state.secret || '';
}
function hasCredential() {
  return Boolean(currentBearerToken());
}
// Auth 토큰 payload에서 sub(아이디)만 꺼내 표시용으로 쓴다. 서명 검증은 서버가 담당한다.
function authTokenSub(token) {
  try {
    var parts = String(token || '').split('.');
    if (parts.length !== 3) return '';
    var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload.sub === 'string' ? payload.sub : '';
  } catch (e) {
    return '';
  }
}
function syncAuthUi() {
  var loggedIn = Boolean(state.authToken);
  var status = el('authStatus');
  var loginBtn = el('authLoginBtn');
  var logoutBtn = el('authLogoutBtn');
  if (status) {
    if (loggedIn) {
      var sub = authTokenSub(state.authToken);
      status.textContent = sub ? 'Auth 로그인됨 · ' + sub : 'Auth 로그인됨';
      status.hidden = false;
    } else if (state.secret) {
      status.textContent = '시크릿 입력됨';
      status.hidden = false;
    } else {
      status.textContent = '';
      status.hidden = true;
    }
  }
  if (loginBtn) loginBtn.hidden = loggedIn;
  if (logoutBtn) logoutBtn.hidden = !hasCredential();
}
var OAUTH_STATE_KEY = 'vault_oauth_state';
function currentOAuthRedirectUri() {
  var u = new URL(window.location.href);
  u.searchParams.delete('code');
  u.searchParams.delete('state');
  u.hash = '';
  return u.toString();
}
function buildAuthRedirectUrl(base) {
  var stateVal = '';
  if (window.crypto && window.crypto.getRandomValues) {
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    stateVal = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  try { sessionStorage.setItem(OAUTH_STATE_KEY, stateVal); } catch (e) {}
  return base + '/login?redirect_uri=' + encodeURIComponent(currentOAuthRedirectUri()) + '&state=' + encodeURIComponent(stateVal);
}
function consumeAuthOAuthCallback() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  if (!base) return Promise.resolve(false);
  var u;
  try { u = new URL(window.location.href); } catch (e) { return Promise.resolve(false); }
  var code = (u.searchParams.get('code') || '').trim();
  var stateParam = (u.searchParams.get('state') || '').trim();
  if (!code) return Promise.resolve(false);
  var redirectUri = currentOAuthRedirectUri();
  u.searchParams.delete('code');
  u.searchParams.delete('state');
  try { window.history.replaceState(null, '', u.toString()); } catch (e) {}
  var expectedState = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_KEY);
  } catch (e) {}
  if (expectedState && stateParam !== expectedState) {
    toast('로그인 보안 상태값이 일치하지 않아요. 다시 로그인해 주세요.', true);
    return Promise.resolve(false);
  }
  return fetch(base + '/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code, redirectUri: redirectUri })
  })
    .then(function (res) { return res.json().catch(function () { return {}; }).then(function (json) { return { ok: res.ok, json: json }; }); })
    .then(function (result) {
      if (!result.ok || !result.json || typeof result.json.token !== 'string' || result.json.token.indexOf('v1.') !== 0) {
        toast('로그인 코드 확인에 실패했어요. 다시 로그인해 주세요.', true);
        return false;
      }
      state.authToken = result.json.token;
      sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, result.json.token);
      syncAuthUi();
      toast('Auth로 로그인했어요');
      return true;
    })
    .catch(function () {
      toast('Auth 서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.', true);
      return false;
    });
}
function openAuthLogin() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  if (!base) { toast('Auth 서비스 주소가 설정되지 않았어요.', true); return; }
  var url = base + '/login?popup=1&origin=' + encodeURIComponent(window.location.origin);
  var popup = window.open(url, 'seedtick-auth', 'width=480,height=680');
  if (!popup) {
    window.location.assign(buildAuthRedirectUrl(base));
  }
}
function logoutAuth() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  state.authToken = '';
  state.secret = '';
  sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  sessionStorage.removeItem('vault_access_secret');
  var input = el('secretInput');
  if (input) input.value = '';
  syncAuthUi();
  renderAll();
  toast('로그아웃했어요');
  if (base) {
    fetch(base + '/auth/logout', { method: 'POST', credentials: 'include' }).catch(function () {});
  }
  loadState();
}
function handleAuthMessage(event) {
  if (!AUTH_SERVICE_URL) return;
  var authOrigin = '';
  try { authOrigin = new URL(AUTH_SERVICE_URL).origin; } catch (e) { return; }
  if (event.origin !== authOrigin) return;
  var data = event.data;
  if (!data || data.type !== 'seedtick-auth') return;
  if (typeof data.token !== 'string' || data.token.indexOf('v1.') !== 0) return;
  state.authToken = data.token;
  sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, data.token);
  syncAuthUi();
  toast('Auth로 로그인했어요');
  loadState();
}
function api(path, opts) {
  opts = opts || {};
  var headers = {};
  var bearer = currentBearerToken();
  if (bearer) headers['Authorization'] = 'Bearer ' + bearer;
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.headers) for (var k in opts.headers) headers[k] = opts.headers[k];
  return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (!res.ok) {
          var msg = (json.error && json.error.message) || ('HTTP ' + res.status);
          if (res.status === 401) {
            msg = hasCredential()
              ? '인증 정보가 맞지 않아요. Auth로 로그인하거나 Vault 접속 시크릿을 확인해 주세요.'
              : '이 작업에는 인증이 필요해요. Auth로 로그인하거나 Vault 접속 시크릿을 확인해 주세요.';
          }
          var err = new Error(msg);
          err.status = res.status;
          err.payload = json;
          throw err;
        }
        return json;
      });
    });
}
function serviceOf(id) {
  for (var i = 0; i < SERVICES.length; i++) if (SERVICES[i].id === id) return SERVICES[i];
  return { id: id, label: id, desc: '', loginUrl: '' };
}
function accountById(id) {
  for (var i = 0; i < state.accounts.length; i++) if (state.accounts[i].id === id) return state.accounts[i];
  return null;
}
function selectedAccount() { return state.selectedAccountId ? accountById(state.selectedAccountId) : null; }
function secretsOf(accountId) {
  return state.secrets.filter(function (s) { return s.accountId === accountId; });
}
function projectsOf(accountId) {
  return state.projects.filter(function (p) { return p.accountId === accountId; });
}
function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  return new Promise(function (resolve, reject) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    try {
      if (document.execCommand('copy')) resolve();
      else reject(new Error('copy failed'));
    } catch (e) {
      reject(e);
    }
    document.body.removeChild(ta);
  });
}
function copySecret(secret, btn) {
  api('/vault/secrets/' + encodeURIComponent(secret.id) + '/reveal').then(function (res) {
    return copyTextToClipboard(res.value || '').then(function () {
      toast('복사했어요');
      if (!btn) return;
      btn.innerHTML = CHECK_ICON;
      btn.classList.add('copied');
      clearTimeout(btn._copyHide);
      btn._copyHide = setTimeout(function () {
        btn.innerHTML = COPY_ICON;
        btn.classList.remove('copied');
      }, 1600);
    });
  }).catch(function (err) {
    toast(err.message || '복사에 실패했어요. 다시 눌러 주세요.', true);
  });
}
function openSheet() {
  if (window.innerWidth > 900) return;
  el('serviceList').classList.add('sheet-open');
  el('accSheetScrim').classList.add('show');
}
function closeSheet() {
  el('serviceList').classList.remove('sheet-open');
  el('accSheetScrim').classList.remove('show');
}
function syncPickerLabel() {
  var label = el('accPickerLabel');
  if (!label) return;
  var acc = selectedAccount();
  label.textContent = acc ? (serviceOf(acc.service).label + ' · ' + acc.alias) : '계정을 선택해 주세요';
}
function renderServices() {
  var host = el('serviceList');
  var html = '';
  SERVICES.forEach(function (svc) {
    var accounts = state.accounts.filter(function (a) { return a.service === svc.id; });
    var open = !!state.openServices[svc.id];
    html += '<div class="acc-item' + (open ? ' open' : '') + '">';
    html += '<button type="button" class="acc-head" data-service="' + svc.id + '"><span>' + esc(svc.label) + '</span>';
    html += '<span class="badge secondary">' + accounts.length + '개</span>';
    html += '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg></button>';
    html += '<div class="acc-panel">';
    if (accounts.length === 0) {
      html += '<div class="empty">아직 등록한 계정이 없어요.<br/>아래에서 별칭만 추가해 주세요.</div>';
    }
    accounts.forEach(function (acc) {
      var sel = state.selectedAccountId === acc.id;
      var sc = secretsOf(acc.id).length;
      var pc = projectsOf(acc.id).length;
      html += '<button type="button" class="key-row' + (sel ? ' sel' : '') + '" data-account="' + acc.id + '">';
      html += '<span class="dot' + (sc > 0 ? ' ok' : '') + '"></span>';
      html += '<span style="flex:1;min-width:0">';
      html += '<span class="key-alias" title="' + esc(acc.alias) + '">' + esc(acc.alias) + '</span>';
      html += '<span class="key-sub" style="display:block">' + esc(acc.loginId || svc.desc || '') + (acc.loginId ? '' : '') + '</span>';
      html += '</span>';
      html += '<span class="badge secondary">키 ' + sc + '</span>';
      html += '<span class="badge secondary">프로젝트 ' + pc + '</span>';
      html += '</button>';
    });
    html += '</div>';
    html += '<div class="add-form">';
    html += '<input class="input" id="alias-' + svc.id + '" placeholder="계정 별칭 (예: 메인 ' + esc(svc.label) + ')" />';
    html += '<button type="button" class="btn secondary icon-responsive" data-add-account="' + svc.id + '" aria-label="계정 추가하기" title="계정 추가하기">' + PLUS_ICON + '<span class="btn-label">계정 추가하기</span></button>';
    html += '</div>';
    html += '</div>';
  });
  host.innerHTML = html;
  host.querySelectorAll('.acc-head').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-service');
      var wasOpen = !!state.openServices[id];
      state.openServices = {};
      if (!wasOpen) state.openServices[id] = true;
      renderServices();
    });
  });
  host.querySelectorAll('[data-account]').forEach(function (btn) {
    btn.addEventListener('click', function () { selectAccount(btn.getAttribute('data-account')); });
  });
  host.querySelectorAll('[data-add-account]').forEach(function (btn) {
    btn.addEventListener('click', function () { addAccount(btn.getAttribute('data-add-account')); });
  });
  host.querySelectorAll('.add-form .input').forEach(function (input) {
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        var svcId = input.id.replace('alias-', '');
        addAccount(svcId);
      }
    });
  });
}
function kindOptions(current) {
  var html = '';
  Object.keys(KIND_LABELS).forEach(function (k) {
    html += '<option value="' + k + '"' + (k === current ? ' selected' : '') + '>' + KIND_LABELS[k] + '</option>';
  });
  return html;
}
function renderDetail() {
  var host = el('detail');
  syncPickerLabel();
  var acc = selectedAccount();
  if (!acc) {
    var guide = !hasCredential()
      ? '상단에서 Auth로 로그인하거나 Vault 접속 시크릿을 입력하고 저장하면 계정 목록이 나타나요'
      : state.loadFailed
        ? '인증 정보가 맞지 않거나 목록을 불러오지 못했어요. Auth로 로그인하거나 Vault 접속 시크릿을 확인해 주세요'
        : '왼쪽에서 계정을 선택하거나, 서비스별로 별칭만 추가해 주세요';
    var html = '<div class="detail-inner">';
    html += '<div class="card"><h2>서비스별 계정 한눈에 보기</h2><div class="desc">' + esc(guide) + '</div>';
    html += '<div class="overview-grid">';
    SERVICES.forEach(function (svc) {
      var list = state.accounts.filter(function (a) { return a.service === svc.id; });
      var secretCount = 0;
      var projectCount = 0;
      list.forEach(function (a) { secretCount += secretsOf(a.id).length; projectCount += projectsOf(a.id).length; });
      html += '<button type="button" class="ov-card" data-overview-service="' + svc.id + '">';
      html += '<span class="t">' + esc(svc.label) + '<span class="badge secondary">' + list.length + '계정</span></span>';
      html += '<span class="d" style="display:block">' + esc(svc.desc) + '</span>';
      html += '<span class="c" style="display:block">키·토큰 ' + secretCount + ' · 관리 프로젝트 ' + projectCount + '</span>';
      html += '</button>';
    });
    html += '</div></div></div>';
    host.innerHTML = html;
    host.querySelectorAll('[data-overview-service]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var svcId = btn.getAttribute('data-overview-service');
        state.openServices = {};
        state.openServices[svcId] = true;
        renderServices();
        openSheet();
      });
    });
    return;
  }
  var svc = serviceOf(acc.service);
  var loginUrl = acc.loginUrl || svc.loginUrl || '';
  var secrets = secretsOf(acc.id);
  var projects = projectsOf(acc.id);
  var html = '<div class="detail-inner">';
  html += '<div class="card">';
  html += '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">';
  html += '<h2 style="margin:0;font-size:16px">' + esc(acc.alias) + '</h2>';
  html += '<span class="badge blue">' + esc(svc.label) + '</span>';
  if (acc.loginId) html += '<span class="badge secondary">' + esc(acc.loginId) + '</span>';
  html += '<span style="flex:1"></span>';
  if (loginUrl) html += '<a class="btn secondary small icon-responsive" href="' + esc(loginUrl) + '" target="_blank" rel="noopener noreferrer">' + EXTERNAL_ICON + '<span class="btn-label">로그인 페이지 열기</span></a>';
  html += '<button type="button" class="btn danger small icon-responsive" data-delete-account="' + acc.id + '" aria-label="계정 삭제하기" title="계정 삭제하기">' + TRASH_ICON + '<span class="btn-label">계정 삭제</span></button>';
  html += '</div>';
  html += '<div class="desc" style="margin-top:6px;margin-bottom:0">' + esc(svc.desc) + (acc.note ? ' · ' + esc(acc.note) : '') + '</div>';
  html += '</div>';
  html += '<div class="card"><h2>접속 정보</h2><div class="desc">아이디(이메일)와 로그인 주소예요. 비밀번호는 아래 비밀값에 넣어요.</div>';
  html += '<div class="field"><label for="accAlias">계정 별칭</label><input id="accAlias" class="input" value="' + esc(acc.alias) + '" placeholder="예: 메인 supabase" /></div>';
  html += '<div class="field"><label for="accLoginId">아이디 · 이메일</label><input id="accLoginId" class="input" value="' + esc(acc.loginId || '') + '" placeholder="예: me@example.com" /></div>';
  html += '<div class="field"><label for="accLoginUrl">로그인 주소</label><input id="accLoginUrl" class="input" value="' + esc(acc.loginUrl || '') + '" placeholder="' + esc(svc.loginUrl || 'https://…') + '" /></div>';
  html += '<div class="field"><label for="accNote">메모</label><input id="accNote" class="input" value="' + esc(acc.note || '') + '" placeholder="예: 회사 계정, 무료 플랜" /></div>';
  html += '<div class="form-row"><button type="button" class="btn blue small" id="btnSaveAccount">' + CHECK_ICON + '<span>저장하기</span></button></div>';
  html += '</div>';
  html += '<div class="card"><h2>비밀값 · 비밀번호·키·토큰</h2><div class="desc">화면에는 마스킹만 보여요. 복사 버튼을 눌렀을 때만 서버에서 가져와 클립보드에 넣어요.</div>';
  if (secrets.length === 0) html += '<div class="empty">아직 등록한 비밀값이 없어요.</div>';
  secrets.forEach(function (s) {
    html += '<div class="row-item">';
    html += '<span class="badge blue">' + esc(KIND_LABELS[s.kind] || s.kind) + '</span>';
    html += '<span class="grow"><span class="strong" style="display:block" title="' + esc(s.label) + '">' + esc(s.label) + '</span><span class="mono" style="display:block">' + esc(s.masked) + '</span></span>';
    html += '<button type="button" class="btn oghost key-action" data-copy-secret="' + s.id + '" title="복사하기" aria-label="복사하기">' + COPY_ICON + '</button>';
    html += '<button type="button" class="btn oghost key-action" data-edit-secret="' + s.id + '" title="수정하기" aria-label="수정하기">' + PENCIL_ICON + '</button>';
    html += '<button type="button" class="btn oghost key-action" data-del-secret="' + s.id + '" title="삭제하기" aria-label="삭제하기">' + TRASH_ICON + '</button>';
    html += '</div>';
    if (state.editingSecretId === s.id) {
      html += '<div class="edit-box">';
      html += '<select class="input" data-edit-secret-kind="' + s.id + '" aria-label="종류">' + kindOptions(s.kind) + '</select>';
      html += '<input class="input" data-edit-secret-label="' + s.id + '" value="' + esc(s.label) + '" placeholder="라벨을 입력해 주세요" aria-label="라벨" />';
      html += '<input class="input" type="password" data-edit-secret-value="' + s.id + '" placeholder="새 값 (바꿀 때만 입력해 주세요)" aria-label="새 값" autocomplete="off" />';
      html += '<div class="edit-actions"><button type="button" class="btn blue small" data-save-secret="' + s.id + '">' + CHECK_ICON + '<span>저장하기</span></button><button type="button" class="btn secondary small" data-cancel-secret="1">' + X_ICON + '<span>취소하기</span></button></div>';
      html += '</div>';
    }
  });
  html += '<div class="form-col" style="margin-top:10px">';
  html += '<select id="newSecretKind" class="input" aria-label="종류">' + kindOptions('api_key') + '</select>';
  html += '<input id="newSecretLabel" class="input" placeholder="라벨 (예: 로그인 비밀번호, anon 키)" aria-label="라벨" />';
  html += '<div class="form-row"><input id="newSecretValue" class="input" type="password" placeholder="비밀번호·키·토큰을 붙여넣어 주세요" aria-label="비밀값" autocomplete="off" />';
  html += '<button type="button" class="btn secondary secret-generate-btn" id="btnGenerateSecret" title="안전한 임의 값 생성" aria-label="안전한 임의 값 생성">임의 생성</button></div>';
  html += '<div><button type="button" class="btn secondary small icon-responsive" id="btnAddSecret">' + PLUS_ICON + '<span class="btn-label">비밀값 추가하기</span></button></div>';
  html += '</div></div>';
  html += '<div class="card"><h2>관리 프로젝트</h2><div class="desc">이 계정에서 관리하는 프로젝트예요. 어떤 계정에 어떤 프로젝트가 있는지 한눈에 볼 수 있어요.</div>';
  if (projects.length === 0) html += '<div class="empty">아직 등록한 프로젝트가 없어요.</div>';
  projects.forEach(function (p) {
    html += '<div class="row-item">';
    html += '<span class="grow"><span class="strong" style="display:block" title="' + esc(p.name) + '">' + esc(p.name) + '</span>';
    if (p.url) html += '<a class="proj-url" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(p.url) + '">' + esc(p.url) + '</a>';
    if (p.note) html += '<span class="key-sub" style="display:block">' + esc(p.note) + '</span>';
    html += '</span>';
    if (p.url) html += '<a class="btn oghost key-action" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="열기" aria-label="열기">' + EXTERNAL_ICON + '</a>';
    html += '<button type="button" class="btn oghost key-action" data-edit-project="' + p.id + '" title="수정하기" aria-label="수정하기">' + PENCIL_ICON + '</button>';
    html += '<button type="button" class="btn oghost key-action" data-del-project="' + p.id + '" title="삭제하기" aria-label="삭제하기">' + TRASH_ICON + '</button>';
    html += '</div>';
    if (state.editingProjectId === p.id) {
      html += '<div class="edit-box">';
      html += '<input class="input" data-edit-project-name="' + p.id + '" value="' + esc(p.name) + '" placeholder="프로젝트명을 입력해 주세요" aria-label="프로젝트명" />';
      html += '<input class="input" data-edit-project-url="' + p.id + '" value="' + esc(p.url || '') + '" placeholder="프로젝트 주소 (선택)" aria-label="프로젝트 주소" />';
      html += '<input class="input" data-edit-project-note="' + p.id + '" value="' + esc(p.note || '') + '" placeholder="메모 (선택)" aria-label="메모" />';
      html += '<div class="edit-actions"><button type="button" class="btn blue small" data-save-project="' + p.id + '">' + CHECK_ICON + '<span>저장하기</span></button><button type="button" class="btn secondary small" data-cancel-project="1">' + X_ICON + '<span>취소하기</span></button></div>';
      html += '</div>';
    }
  });
  html += '<div class="form-col" style="margin-top:10px">';
  html += '<input id="newProjectName" class="input" placeholder="프로젝트명 (예: seedtick-web)" aria-label="프로젝트명" />';
  html += '<input id="newProjectUrl" class="input" placeholder="프로젝트 주소 (선택, 예: https://…)" aria-label="프로젝트 주소" />';
  html += '<input id="newProjectNote" class="input" placeholder="메모 (선택)" aria-label="메모" />';
  html += '<div><button type="button" class="btn secondary small icon-responsive" id="btnAddProject">' + PLUS_ICON + '<span class="btn-label">프로젝트 추가하기</span></button></div>';
  html += '</div></div>';
  html += '</div>';
  host.innerHTML = html;
  var saveAccBtn = el('btnSaveAccount');
  if (saveAccBtn) saveAccBtn.addEventListener('click', saveAccountInfo);
  var delAccBtn = host.querySelector('[data-delete-account]');
  if (delAccBtn) delAccBtn.addEventListener('click', function () { deleteAccount(acc.id); });
  var addSecretBtn = el('btnAddSecret');
  if (addSecretBtn) addSecretBtn.addEventListener('click', addSecret);
  var generateSecretBtn = el('btnGenerateSecret');
  if (generateSecretBtn) generateSecretBtn.addEventListener('click', generateSecret);
  var addProjectBtn = el('btnAddProject');
  if (addProjectBtn) addProjectBtn.addEventListener('click', addProject);
  host.querySelectorAll('[data-copy-secret]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var s = null;
      state.secrets.forEach(function (x) { if (x.id === btn.getAttribute('data-copy-secret')) s = x; });
      if (s) copySecret(s, btn);
    });
  });
  host.querySelectorAll('[data-edit-secret]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-edit-secret');
      state.editingSecretId = state.editingSecretId === id ? null : id;
      renderDetail();
    });
  });
  host.querySelectorAll('[data-cancel-secret]').forEach(function (btn) {
    btn.addEventListener('click', function () { state.editingSecretId = null; renderDetail(); });
  });
  host.querySelectorAll('[data-save-secret]').forEach(function (btn) {
    btn.addEventListener('click', function () { saveSecretEdit(btn.getAttribute('data-save-secret')); });
  });
  host.querySelectorAll('[data-del-secret]').forEach(function (btn) {
    btn.addEventListener('click', function () { deleteSecret(btn.getAttribute('data-del-secret')); });
  });
  host.querySelectorAll('[data-edit-project]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-edit-project');
      state.editingProjectId = state.editingProjectId === id ? null : id;
      renderDetail();
    });
  });
  host.querySelectorAll('[data-cancel-project]').forEach(function (btn) {
    btn.addEventListener('click', function () { state.editingProjectId = null; renderDetail(); });
  });
  host.querySelectorAll('[data-save-project]').forEach(function (btn) {
    btn.addEventListener('click', function () { saveProjectEdit(btn.getAttribute('data-save-project')); });
  });
  host.querySelectorAll('[data-del-project]').forEach(function (btn) {
    btn.addEventListener('click', function () { deleteProject(btn.getAttribute('data-del-project')); });
  });
}
function renderAll() {
  renderServices();
  renderDetail();
}
function selectAccount(id) {
  state.selectedAccountId = id;
  state.editingSecretId = null;
  state.editingProjectId = null;
  var acc = accountById(id);
  if (acc) {
    state.openServices = {};
    state.openServices[acc.service] = true;
  }
  if (window.innerWidth <= 900) closeSheet();
  renderAll();
  el('detail').scrollTop = 0;
}
function loadState() {
  return api('/vault/state').then(function (res) {
    state.accounts = res.accounts || [];
    state.secrets = res.secrets || [];
    state.projects = res.projects || [];
    if (Array.isArray(res.services) && res.services.length) SERVICES = res.services;
    state.supabaseConfigured = res.supabaseConfigured !== false;
    state.loaded = true;
    state.loadFailed = false;
    if (state.selectedAccountId && !accountById(state.selectedAccountId)) state.selectedAccountId = null;
    renderAll();
    return true;
  }).catch(function () {
    state.loadFailed = true;
    state.loaded = true;
    renderAll();
    return false;
  });
}
function addAccount(serviceId) {
  var input = el('alias-' + serviceId);
  var alias = input ? input.value.trim() : '';
  if (!alias) {
    toast('계정 별칭을 입력해 주세요. 예: 메인 ' + serviceOf(serviceId).label, true);
    if (input) input.focus();
    return;
  }
  api('/vault/accounts', { method: 'POST', body: { service: serviceId, alias: alias } }).then(function (acc) {
    toast('계정을 추가했어요');
    return loadState().then(function () {
      if (acc && acc.id) selectAccount(acc.id);
    });
  }).catch(function (err) {
    toast(err.message || '계정 추가에 실패했어요.', true);
  });
}
function saveAccountInfo() {
  var acc = selectedAccount();
  if (!acc) return;
  var body = {
    alias: el('accAlias').value,
    loginId: el('accLoginId').value,
    loginUrl: el('accLoginUrl').value,
    note: el('accNote').value
  };
  api('/vault/accounts/' + encodeURIComponent(acc.id), { method: 'PATCH', body: body }).then(function () {
    toast('저장했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '저장에 실패했어요.', true);
  });
}
function deleteAccount(id) {
  var acc = accountById(id);
  if (!acc) return;
  if (!confirm('"' + acc.alias + '" 계정을 삭제할까요? 비밀값과 프로젝트도 함께 삭제돼요.')) return;
  api('/vault/accounts/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
    state.selectedAccountId = null;
    toast('계정을 삭제했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '삭제에 실패했어요.', true);
  });
}
function addSecret() {
  var acc = selectedAccount();
  if (!acc) { toast('계정을 먼저 선택해 주세요.', true); return; }
  var body = {
    accountId: acc.id,
    kind: el('newSecretKind').value,
    label: el('newSecretLabel').value,
    value: el('newSecretValue').value
  };
  api('/vault/secrets', { method: 'POST', body: body }).then(function () {
    toast('비밀값을 추가했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '추가에 실패했어요.', true);
  });
}
function generateSecret() {
  if (!window.crypto || !window.crypto.getRandomValues) {
    toast('이 환경에서는 안전한 임의 값을 만들 수 없어요.', true);
    return;
  }
  var bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  el('newSecretValue').value = Array.from(bytes, function (byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
  el('newSecretValue').focus();
}
function saveSecretEdit(id) {
  var kindEl = document.querySelector('[data-edit-secret-kind="' + id + '"]');
  var labelEl = document.querySelector('[data-edit-secret-label="' + id + '"]');
  var valueEl = document.querySelector('[data-edit-secret-value="' + id + '"]');
  var body = {
    kind: kindEl ? kindEl.value : undefined,
    label: labelEl ? labelEl.value : undefined
  };
  if (valueEl && valueEl.value.trim()) body.value = valueEl.value;
  api('/vault/secrets/' + encodeURIComponent(id), { method: 'PATCH', body: body }).then(function () {
    state.editingSecretId = null;
    toast('저장했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '저장에 실패했어요.', true);
  });
}
function deleteSecret(id) {
  if (!confirm('이 비밀값을 삭제할까요?')) return;
  api('/vault/secrets/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
    toast('삭제했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '삭제에 실패했어요.', true);
  });
}
function addProject() {
  var acc = selectedAccount();
  if (!acc) { toast('계정을 먼저 선택해 주세요.', true); return; }
  var body = {
    accountId: acc.id,
    name: el('newProjectName').value,
    url: el('newProjectUrl').value,
    note: el('newProjectNote').value
  };
  api('/vault/projects', { method: 'POST', body: body }).then(function () {
    toast('프로젝트를 추가했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '추가에 실패했어요.', true);
  });
}
function saveProjectEdit(id) {
  var nameEl = document.querySelector('[data-edit-project-name="' + id + '"]');
  var urlEl = document.querySelector('[data-edit-project-url="' + id + '"]');
  var noteEl = document.querySelector('[data-edit-project-note="' + id + '"]');
  var body = {
    name: nameEl ? nameEl.value : undefined,
    url: urlEl ? urlEl.value : undefined,
    note: noteEl ? noteEl.value : undefined
  };
  api('/vault/projects/' + encodeURIComponent(id), { method: 'PATCH', body: body }).then(function () {
    state.editingProjectId = null;
    toast('저장했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '저장에 실패했어요.', true);
  });
}
function deleteProject(id) {
  if (!confirm('이 프로젝트를 삭제할까요?')) return;
  api('/vault/projects/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
    toast('삭제했어요');
    return loadState();
  }).catch(function (err) {
    toast(err.message || '삭제에 실패했어요.', true);
  });
}
el('secretInput').value = state.secret;
syncAuthUi();
el('authLoginBtn').addEventListener('click', openAuthLogin);
el('authLogoutBtn').addEventListener('click', logoutAuth);
window.addEventListener('message', handleAuthMessage);
el('secretSave').addEventListener('click', function () {
  state.secret = el('secretInput').value.trim();
  sessionStorage.setItem('vault_access_secret', state.secret);
  syncAuthUi();
  toast(state.secret ? '시크릿을 저장했어요' : '시크릿을 지웠어요');
  loadState();
});
el('secretInput').addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') el('secretSave').click();
});
el('accPickerBtn').addEventListener('click', openSheet);
el('accSheetScrim').addEventListener('click', closeSheet);
renderAll();
consumeAuthOAuthCallback().then(function () { loadState(); });
</script>
</body>
</html>`;
