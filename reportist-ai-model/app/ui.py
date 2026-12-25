"""모델 카탈로그/예측 화면 (게이트웨이 관리 페이지와 같은 좌측 목록 레이아웃)."""

UI_HTML = r"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<title>AI 모델 관리</title>
<style>
:root{
  --bg:#0a0a0b; --panel:#101012; --panel2:#151518; --hover:#1c1c20; --sel:#232329;
  --border:#26262b; --border2:#32323a; --text:#ececf1; --muted:#9a9aa3; --faint:#6d6d76;
  --blue:#2f6fed; --blue-hover:#3d7dff; --green:#3ecf8e; --red:#f2555a; --amber:#f5c451;
}
*{box-sizing:border-box}
*::-webkit-scrollbar{width:10px;height:10px}
*::-webkit-scrollbar-thumb{background:#2e2e34;border-radius:8px;border:3px solid transparent;background-clip:padding-box}
*::-webkit-scrollbar-track{background:transparent}
html,body{height:100%}
body{margin:0;overflow:hidden;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif;font-size:14px;line-height:1.45}
.app{display:flex;flex-direction:column;height:100dvh}
header.top{min-height:52px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:8px 16px;border-bottom:1px solid var(--border);background:var(--panel)}
h1{font-size:14px;font-weight:650;margin:0;white-space:nowrap;letter-spacing:-0.01em}
.top .spacer{flex:1}
.secret{display:flex;gap:8px;align-items:center}
.secret .input{width:210px}
input[type="password"]{letter-spacing:1px}
.input{height:36px;border-radius:8px;border:1px solid var(--border2);background:#17171a;color:var(--text);padding:0 12px;font-size:13.5px;width:100%}
.input:focus{outline:2px solid var(--blue);outline-offset:1px}
.input::placeholder{color:var(--faint)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--border2);font-size:13.5px;font-weight:600;cursor:pointer;transition:background .12s,transform .05s;background:#26262c;color:var(--text);white-space:nowrap}
.btn:hover{background:#303038}
.btn:active{transform:scale(.98)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.btn.blue{background:var(--blue);border-color:transparent;color:#fff}
.btn.blue:hover{background:var(--blue-hover)}
.btn.oghost{background:transparent;color:var(--muted);border-color:transparent;min-height:34px;padding:0 8px}
.btn.oghost:hover{background:var(--hover);color:var(--text)}
.layout{flex:1;min-height:0;display:flex}
aside.side{width:304px;flex-shrink:0;border-right:1px solid var(--border);background:var(--panel);display:flex;flex-direction:column;overflow:hidden}
.side-tools{display:flex;gap:8px;padding:12px 12px 8px}
.side-tools .input{flex:1;min-width:0}
.model-list{overflow-y:auto;padding:4px 8px calc(10px + env(safe-area-inset-bottom))}
.model-item{width:100%;display:block;text-align:left;padding:10px 11px;border:1px solid transparent;border-radius:10px;background:none;color:var(--text);cursor:pointer;margin-bottom:4px}
.model-item:hover{background:var(--hover)}
.model-item.sel{background:var(--sel);border-color:var(--border2)}
.mi-top{display:flex;align-items:center;gap:8px}
.mi-name{flex:1;min-width:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mi-desc{margin-top:3px;font-size:12.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.mi-meta{margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:11.5px;color:var(--faint)}
.badge{display:inline-flex;align-items:center;border-radius:999px;border:1px solid var(--border2);padding:1px 8px;font-size:11.5px;font-weight:600;line-height:1.6;white-space:nowrap;color:var(--muted)}
.badge.green{border-color:rgba(62,207,142,.45);color:var(--green);background:rgba(47,191,113,.1)}
.badge.red{border-color:rgba(242,85,90,.45);color:#ff8f94;background:rgba(242,85,90,.1)}
.dot{width:7px;height:7px;border-radius:999px;flex-shrink:0;background:#4a4a52}
.dot.ok{background:var(--green)} .dot.bad{background:var(--red)}
main.main{flex:1;min-width:0;min-height:0;overflow-y:auto;background:var(--bg)}
.wrap{max-width:880px;margin:0 auto;padding:22px 20px 40px;display:flex;flex-direction:column;gap:14px}
.detail-head h2{font-size:20px;font-weight:700;margin:0 0 6px}
.detail-head .model-id{font-family:ui-monospace,monospace;font-size:12.5px;color:var(--muted)}
.badge-row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.card{background:var(--panel);border:1px solid var(--border);border-radius:16px;padding:18px}
.card h3{font-size:14px;font-weight:700;margin:0 0 10px}
.card p{margin:0;color:var(--muted);font-size:14px;line-height:1.65;white-space:pre-wrap}
.card p + p{margin-top:8px}
.kv{display:flex;flex-direction:column}
.kv-row{display:flex;gap:12px;padding:9px 0;border-bottom:1px solid var(--border);font-size:13.5px}
.kv-row:last-child{border-bottom:none}
.kv-row dt{width:150px;flex-shrink:0;color:var(--faint)}
.kv-row dd{margin:0;min-width:0;word-break:break-word}
.metric-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
.metric{background:var(--panel2);border:1px solid var(--border);border-radius:12px;padding:12px}
.metric .k{font-size:12px;color:var(--faint);margin-bottom:4px}
.metric .v{font-size:17px;font-weight:700}
details{margin-top:12px;color:var(--muted);font-size:12.5px}
details pre{background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:12px;overflow:auto;font-size:12px;line-height:1.6}
.feat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.feat label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px;font-family:ui-monospace,monospace}
.feat .input{height:40px}
.feat.missing .input{border-color:var(--red)}
.seg{display:inline-flex;background:var(--panel2);border:1px solid var(--border);border-radius:9px;padding:3px;gap:2px}
.seg button{border:none;background:none;padding:7px 14px;border-radius:6px;font-size:13px;font-weight:600;color:var(--muted);cursor:pointer;min-height:34px}
.seg button:hover{color:var(--text)}
.seg button.on{background:#33333b;color:var(--text)}
.json-box{width:100%;min-height:180px;font-family:ui-monospace,monospace;font-size:12.5px;line-height:1.55;resize:vertical;padding:12px}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.hint{font-size:12.5px;color:var(--faint)}
.result-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
.result-cell{background:var(--panel2);border:1px solid var(--border);border-radius:12px;padding:14px}
.result-cell .k{font-size:12.5px;color:var(--muted);margin-bottom:4px}
.result-cell .v{font-size:22px;font-weight:800}
.result-cell .sub{font-size:12px;color:var(--faint);margin-top:2px}
.error-box{background:rgba(242,85,90,.12);border:1px solid rgba(242,85,90,.4);color:#ffb3b8;border-radius:12px;padding:14px;font-size:13.5px;white-space:pre-wrap}
.empty{margin:auto;text-align:center;color:var(--faint);font-size:14px;padding:20px}
.empty .big{font-size:34px;margin-bottom:8px}
.toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(16px);background:#ececf1;color:#141416;border:1px solid #3a3a41;padding:11px 18px;border-radius:999px;font-size:13.5px;font-weight:600;opacity:0;pointer-events:none;transition:all .2s;z-index:99;max-width:90vw;text-align:center;box-shadow:0 10px 32px rgba(0,0,0,.5)}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.toast.err{background:#3d1618;border-color:rgba(242,85,90,.5);color:#ffb3b8}
.spin{display:inline-block;width:15px;height:15px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:999px;animation:sp .7s linear infinite;vertical-align:-2px}
@keyframes sp{to{transform:rotate(360deg)}}
@media (max-width:900px){
  header.top{flex-wrap:wrap}
  .secret{flex:1 1 100%} .secret .input{flex:1;width:auto}
  .layout{flex-direction:column}
  aside.side{width:100%;max-height:36dvh;border-right:none;border-bottom:1px solid var(--border)}
  .wrap{padding:16px 12px 32px}
  .input{font-size:14px;height:40px}
  .kv-row dt{width:110px}
}
</style>
</head>
<body>
<div class="app">
  <header class="top">
    <h1>AI 모델 관리</h1>
    <div class="spacer"></div>
    <div class="secret">
      <input id="secretInput" class="input" type="password" placeholder="예측 시크릿 (서버에 설정한 경우에만)" aria-label="예측 시크릿" />
      <button id="secretSave" class="btn" type="button">저장하기</button>
    </div>
  </header>
  <div class="layout">
    <aside class="side">
      <div class="side-tools">
        <input id="modelSearch" class="input" type="search" placeholder="모델 검색" aria-label="모델 검색" />
        <button id="refreshBtn" class="btn" type="button">새로고침</button>
      </div>
      <div class="model-list" id="modelList"></div>
    </aside>
    <main class="main" id="main"></main>
  </div>
</div>
<div id="toast" class="toast"></div>
<script>
var state = { models: [], detail: null, mode: 'form', predicting: false };
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function toast(msg, isErr) {
  var el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(el._t);
  el._t = setTimeout(function () { el.className = 'toast'; }, 2600);
}
function fmtNum(key, v) {
  if (typeof v !== 'number') return String(v);
  if (/_rows$|count|^best_iteration$|^horizon_days$/.test(key)) return Math.round(v).toLocaleString('ko-KR');
  if (/_pct$/i.test(key)) return v.toFixed(2) + '%';
  if (/auc|_ic$|_corr$/i.test(key)) return v.toFixed(4);
  if (/(rate|ret|accuracy)/i.test(key) && Math.abs(v) <= 1.5) return (v * 100).toFixed(2) + '%';
  return Number.isInteger(v) ? v.toLocaleString('ko-KR') : String(Math.round(v * 10000) / 10000);
}
function statusBadge(m) {
  if (m.status === 'ready') return '<span class="badge green">준비됐어요</span>';
  if (m.status === 'missing_artifact') return '<span class="badge red">파일이 없어요</span>';
  return '<span class="badge red">확인해 주세요</span>';
}
function renderList() {
  var q = document.getElementById('modelSearch').value.trim().toLowerCase();
  var box = document.getElementById('modelList');
  var items = state.models.filter(function (m) {
    return !q || (m.name + ' ' + m.id + ' ' + m.description).toLowerCase().indexOf(q) !== -1;
  });
  if (!items.length) {
    box.innerHTML = '<div class="empty"><div class="big">📭</div>아직 등록된 모델이 없어요<br/>data/models/ 폴더에 모델을 넣어 주세요</div>';
    return;
  }
  box.innerHTML = items.map(function (m) {
    var sel = state.detail && state.detail.id === m.id ? ' sel' : '';
    return '<button type="button" class="model-item' + sel + '" data-id="' + esc(m.id) + '">'
      + '<span class="mi-top"><span class="dot ' + (m.status === 'ready' ? 'ok' : 'bad') + '"></span>'
      + '<span class="mi-name">' + esc(m.name) + '</span>' + statusBadge(m) + '</span>'
      + (m.description ? '<span class="mi-desc">' + esc(m.description) + '</span>' : '')
      + '<span class="mi-meta"><span>v' + esc(m.version) + '</span><span>피처 ' + m.feature_count + '개</span>'
      + (m.created_at ? '<span>' + esc(m.created_at) + '</span>' : '') + '</span></button>';
  }).join('');
  box.querySelectorAll('.model-item').forEach(function (btn) {
    btn.addEventListener('click', function () { selectModel(btn.getAttribute('data-id')); });
  });
}
function metricCards(metrics) {
  var rows = Object.keys(metrics || {}).filter(function (k) { return k !== 'feature_columns'; })
    .map(function (k) {
      var v = metrics[k];
      if (typeof v === 'object') return '';
      return '<div class="metric"><div class="k">' + esc(k) + '</div><div class="v">' + esc(fmtNum(k, v)) + '</div></div>';
    }).join('');
  if (!rows) return '<p>아직 기록된 성능 지표가 없어요</p>';
  return '<div class="metric-grid">' + rows + '</div>'
    + '<details><summary>원본 지표 전체 보기</summary><pre>' + esc(JSON.stringify(metrics, null, 2)) + '</pre></details>';
}
function renderDetail(d) {
  var main = document.getElementById('main');
  var feats = d.feature_columns.map(function (f) {
    var sample = d.sample_input && d.sample_input[f] != null ? d.sample_input[f] : '';
    return '<div class="feat" data-feat="' + esc(f) + '"><label for="feat-' + esc(f) + '">' + esc(f) + '</label>'
      + '<input class="input" id="feat-' + esc(f) + '" type="number" step="any" inputmode="decimal" placeholder="' + esc(sample) + '" /></div>';
  }).join('');
  var featNames = d.feature_columns.map(function (f, i) {
    return '<span class="badge">' + (i + 1) + '. ' + esc(f) + '</span>';
  }).join(' ');
  var outFields = Object.keys((d.output_schema || {}).properties || {}).map(function (k) {
    return '<div class="kv-row"><dt>' + esc(k) + '</dt><dd>' + esc((d.output_schema.properties[k] || {}).type || '') + '</dd></div>';
  }).join('');
  main.innerHTML = '<div class="wrap">'
    + '<div class="detail-head"><h2>' + esc(d.name) + '</h2>'
    + '<div class="model-id">' + esc(d.id) + ' · v' + esc(d.version) + (d.created_at ? ' · ' + esc(d.created_at) + '에 만들었어요' : '') + '</div>'
    + '<div class="badge-row">' + statusBadge(d)
    + '<span class="badge">' + esc(d.kind) + '</span><span class="badge">' + esc(d.predictor) + '</span>'
    + (d.threshold != null ? '<span class="badge">기준값 ' + esc(d.threshold) + '</span>' : '')
    + (d.tags || []).map(function (t) { return '<span class="badge">' + esc(t) + '</span>'; }).join('')
    + '</div></div>'
    + (d.error ? '<div class="error-box">' + esc(d.error) + '\n파일을 넣은 뒤 새로고침해 주세요.</div>' : '')
    + '<section class="card"><h3>개요</h3><p>' + esc(d.description || '설명이 아직 없어요') + '</p>'
    + (d.purpose ? '<p><strong>목적.</strong> ' + esc(d.purpose) + '</p>' : '') + '</section>'
    + '<section class="card"><h3>입력 데이터 · ' + d.feature_columns.length + '개</h3><p>아래 예측 테스트에서 이 피처들을 입력해요.</p><div style="margin-top:10px;line-height:2.2">' + featNames + '</div></section>'
    + '<section class="card"><h3>출력 데이터</h3>'
    + (d.output_description ? '<p>' + esc(d.output_description) + '</p>' : '')
    + '<dl class="kv">' + (outFields || '<div class="kv-row"><dt>출력</dt><dd>예측 결과를 반환해요</dd></div>') + '</dl></section>'
    + '<section class="card"><h3>성능</h3>' + metricCards(d.metrics) + '</section>'
    + '<section class="card"><h3>예측 테스트</h3>'
    + '<div class="actions" style="margin-bottom:12px"><div class="seg" role="tablist" aria-label="입력 방식">'
    + '<button type="button" id="modeForm" class="on">폼 입력</button><button type="button" id="modeJson">JSON 입력</button></div>'
    + '<button type="button" class="btn oghost" id="sampleBtn">예시 값 넣기</button>'
    + '<span class="hint">숫자를 모두 채우면 예측할 수 있어요</span></div>'
    + '<div id="formPane"><div class="feat-grid">' + feats + '</div></div>'
    + '<div id="jsonPane" hidden><textarea class="input json-box" id="jsonInput" spellcheck="false" aria-label="JSON 입력"></textarea></div>'
    + '<div class="actions" style="margin-top:14px"><button type="button" class="btn blue" id="predictBtn" style="min-height:44px;padding:0 22px">예측하기</button>'
    + '<span class="hint" id="predictHint"></span></div>'
    + '<div id="predictResult" style="margin-top:14px"></div>'
    + '</section>'
    + '<section class="card"><h3>파일</h3><dl class="kv">'
    + (d.artifacts || []).map(function (a) {
      return '<div class="kv-row"><dt>' + esc(a.file) + '</dt><dd>' + (a.exists ? Math.round(a.size_bytes / 1024).toLocaleString('ko-KR') + ' KB' : '없어요') + '</dd></div>';
    }).join('')
    + '</dl></section></div>';
  wirePredict(d);
}
function collectForm(d) {
  var inputs = {}, missing = [];
  d.feature_columns.forEach(function (f) {
    var el = document.getElementById('feat-' + f);
    var wrap = el ? el.closest('.feat') : null;
    if (wrap) wrap.classList.remove('missing');
    var v = el ? el.value.trim() : '';
    if (v === '') { missing.push(f); if (wrap) wrap.classList.add('missing'); return; }
    var n = Number(v);
    if (!isFinite(n)) { missing.push(f + ' (숫자가 아니에요)'); if (wrap) wrap.classList.add('missing'); return; }
    inputs[f] = n;
  });
  return { inputs: inputs, missing: missing };
}
function fillForm(d, inputs) {
  d.feature_columns.forEach(function (f) {
    var el = document.getElementById('feat-' + f);
    if (el && inputs[f] != null) el.value = inputs[f];
  });
}
function showError(msg) {
  document.getElementById('predictResult').innerHTML = '<div class="error-box">' + esc(msg) + '</div>';
}
function wirePredict(d) {
  var modeForm = document.getElementById('modeForm'), modeJson = document.getElementById('modeJson');
  function setMode(m) {
    state.mode = m;
    modeForm.className = m === 'form' ? 'on' : '';
    modeJson.className = m === 'json' ? 'on' : '';
    document.getElementById('formPane').hidden = m !== 'form';
    document.getElementById('jsonPane').hidden = m !== 'json';
    if (m === 'json') {
      var c = collectForm(d);
      document.getElementById('jsonInput').value = JSON.stringify(c.inputs, null, 2);
    } else {
      try { fillForm(d, JSON.parse(document.getElementById('jsonInput').value || '{}')); } catch (e) {}
    }
  }
  modeForm.addEventListener('click', function () { setMode('form'); });
  modeJson.addEventListener('click', function () { setMode('json'); });
  document.getElementById('sampleBtn').addEventListener('click', function () {
    if (state.mode === 'json') {
      document.getElementById('jsonInput').value = JSON.stringify(d.sample_input || {}, null, 2);
    } else { fillForm(d, d.sample_input || {}); }
    toast('예시 값을 넣었어요');
  });
  document.getElementById('predictBtn').addEventListener('click', function () { runPredict(d); });
}
function resultCards(r) {
  var o = r.outputs || {}, cells = [];
  if (o.probability != null) {
    cells.push('<div class="result-cell"><div class="k">확률</div><div class="v">' + (o.probability * 100).toFixed(1) + '%</div><div class="sub">' + o.probability.toFixed(4) + '</div></div>');
  }
  if (o.expected_value != null) {
    var shownEv = r.target_unit === 'percent'
      ? (o.expected_value >= 0 ? '+' : '') + o.expected_value.toFixed(2) + '%'
      : (Math.abs(o.expected_value) <= 1.5 ? (o.expected_value * 100).toFixed(2) + '%' : o.expected_value.toFixed(4));
    cells.push('<div class="result-cell"><div class="k">기대값</div><div class="v">' + shownEv + '</div><div class="sub">' + o.expected_value + '</div></div>');
  }
  if (o.label != null) {
    cells.push('<div class="result-cell"><div class="k">신호</div><div class="v" style="font-size:17px">' + (o.label === 'positive' ? '긍정 신호예요' : '부정 신호예요') + '</div><div class="sub">기준값 ' + r.threshold + '</div></div>');
  }
  if (o.prediction != null && o.probability == null) {
    var shownPred = typeof o.prediction === 'number' ? o.prediction.toFixed(4) : String(o.prediction);
    cells.push('<div class="result-cell"><div class="k">예측값</div><div class="v">' + esc(shownPred) + '</div><div class="sub">' + esc(o.prediction) + '</div></div>');
  }
  return '<div class="result-grid">' + cells.join('') + '</div>'
    + '<div class="actions" style="margin-top:12px"><button type="button" class="btn oghost" id="copyRespBtn">응답 복사하기</button>'
    + '<span class="hint">' + r.latency_ms + 'ms · ' + esc(r.predicted_at) + '</span></div>'
    + '<details open><summary>응답 원본 보기</summary><pre id="respRaw">' + esc(JSON.stringify(r, null, 2)) + '</pre></details>';
}
async function runPredict(d) {
  if (state.predicting) return;
  var inputs;
  if (state.mode === 'json') {
    try { inputs = JSON.parse(document.getElementById('jsonInput').value || '{}'); }
    catch (e) { showError('JSON 형식이 맞지 않아요. { } 안에 키와 값을 넣어 주세요.'); return; }
  } else {
    var c = collectForm(d);
    if (c.missing.length) { showError('아직 비어 있는 값이 있어요. 채워 주세요:\n' + c.missing.join(', ')); return; }
    inputs = c.inputs;
  }
  var btn = document.getElementById('predictBtn'), hint = document.getElementById('predictHint');
  state.predicting = true;
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> 예측 중이에요';
  hint.textContent = '';
  try {
    var headers = { 'Content-Type': 'application/json' };
    var secret = sessionStorage.getItem('aimodel_secret') || '';
    if (secret) headers['X-Model-Secret'] = secret;
    var res = await fetch('/api/models/' + encodeURIComponent(d.id) + '/predict', {
      method: 'POST', headers: headers, body: JSON.stringify(inputs)
    });
    var data = await res.json();
    if (!res.ok) { showError(data.detail || '예측에 실패했어요. 잠시 뒤에 다시 시도해 주세요.'); return; }
    document.getElementById('predictResult').innerHTML = resultCards(data);
    var copyBtn = document.getElementById('copyRespBtn');
    if (copyBtn) copyBtn.addEventListener('click', function () {
      navigator.clipboard.writeText(document.getElementById('respRaw').textContent).then(function () { toast('응답을 복사했어요'); });
    });
    toast('예측을 마쳤어요');
  } catch (e) {
    showError('연결이 어려워요. 서버가 켜져 있는지 확인하고 다시 시도해 주세요.');
  } finally {
    state.predicting = false;
    btn.disabled = false;
    btn.textContent = '예측하기';
  }
}
async function selectModel(id) {
  try {
    var res = await fetch('/api/models/' + encodeURIComponent(id));
    var d = await res.json();
    if (!res.ok) { toast(d.detail || '모델을 불러오지 못했어요', true); return; }
    state.detail = d;
    state.mode = 'form';
    renderList();
    renderDetail(d);
    document.querySelector('main.main').scrollTop = 0;
  } catch (e) { toast('연결이 어려워요. 다시 시도해 주세요.', true); }
}
async function loadModels() {
  try {
    var res = await fetch('/api/models');
    var data = await res.json();
    state.models = data.models || [];
    renderList();
    if (state.models.length && !state.detail) selectModel(state.models[0].id);
    else if (!state.models.length) {
      document.getElementById('main').innerHTML = '<div class="empty"><div class="big">📭</div>아직 등록된 모델이 없어요<br/>data/models/ 폴더에 모델을 넣어 주세요</div>';
    }
  } catch (e) {
    document.getElementById('modelList').innerHTML = '<div class="empty">연결이 어려워요<br/>새로고침해 주세요</div>';
  }
}
document.getElementById('secretInput').value = sessionStorage.getItem('aimodel_secret') || '';
document.getElementById('secretSave').addEventListener('click', function () {
  sessionStorage.setItem('aimodel_secret', document.getElementById('secretInput').value.trim());
  toast('시크릿을 저장했어요');
});
document.getElementById('modelSearch').addEventListener('input', renderList);
document.getElementById('refreshBtn').addEventListener('click', function () { loadModels().then(function () { toast('새로고침했어요'); }); });
loadModels();
</script>
</body>
</html>
"""
