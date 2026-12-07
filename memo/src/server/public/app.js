const state = {
  graph: null,
  tags: [],
  mode: 'default',
  draftId: null,
  answers: new Map(),
  revealed: new Set(),
};

const el = (id) => document.getElementById(id);

function toast(message) {
  const node = el('toast');
  node.textContent = message;
  node.classList.remove('hidden');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => node.classList.add('hidden'), 3200);
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || '잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.');
  }
  return data;
}

function post(path, body) {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

async function busy(button, task) {
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = '<span class="button-label"><span class="loading-dot"></span> 처리 중</span>';
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

function tagQuery() {
  return state.tags.join(',');
}

async function loadGraph() {
  const data = await api('/api/graph');
  state.graph = data.graph;
  renderTagFilters();
  await renderList();
}

function renderTagFilters() {
  const container = el('tag-filters');
  container.replaceChildren();
  const all = document.createElement('button');
  all.type = 'button';
  all.className = `tag-filter${state.tags.length === 0 ? ' active' : ''}`;
  all.textContent = '전체';
  all.addEventListener('click', () => {
    state.tags = [];
    renderTagFilters();
    renderList();
  });
  container.append(all);

  for (const name of Object.keys(state.graph?.tags ?? {})) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `tag-filter${state.tags.includes(name) ? ' active' : ''}`;
    chip.textContent = name;
    chip.addEventListener('click', () => {
      state.tags = state.tags.includes(name)
        ? state.tags.filter((tag) => tag !== name)
        : [...state.tags, name];
      renderTagFilters();
      renderList();
    });
    container.append(chip);
  }
}

function visibleNodes() {
  return Object.values(state.graph?.nodes ?? {})
    .filter(
      (node) => node.status !== 'archived' && state.tags.every((tag) => node.tags.includes(tag))
    )
    .sort((a, b) => {
      const aDue = a.status === 'open' ? (a.deadline ?? '9999-12-31') : '9999-12-31';
      const bDue = b.status === 'open' ? (b.deadline ?? '9999-12-31') : '9999-12-31';
      return aDue.localeCompare(bDue) || b.updatedAt.localeCompare(a.updatedAt);
    });
}

function emptyState() {
  const box = document.createElement('div');
  box.className = 'empty-state';
  const emoji = document.createElement('div');
  emoji.className = 'emoji';
  emoji.textContent = '📭';
  const title = document.createElement('h3');
  title.textContent = '아직 메모가 없어요';
  const description = document.createElement('p');
  description.textContent = '첫 메모를 남기면 여기에 나타나요';
  box.append(emoji, title, description);
  return box;
}

function makeButton(label, className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

async function revealSecrets(node, container) {
  const refs = [...new Set(node.content.match(/@secret_\d+/g) ?? [])];
  container.replaceChildren();
  if (refs.length === 0) return;
  const key = node.id;
  const button = makeButton(
    state.revealed.has(key) ? '민감 정보 다시 가리기' : '민감 정보 보기',
    'ghost-button',
    () => {
      if (state.revealed.has(key)) state.revealed.delete(key);
      else state.revealed.add(key);
      revealSecrets(node, container);
    }
  );
  container.append(button);
  if (state.revealed.has(key)) {
    for (const ref of refs) {
      const data = await api(`/api/secret/${encodeURIComponent(ref)}`);
      const value = document.createElement('div');
      value.className = 'secret-value';
      value.textContent = `${ref} = ${data.value}`;
      container.append(value);
    }
  }
}

function nodeCard(node) {
  const card = document.createElement('article');
  card.className = `node${node.status === 'done' ? ' done' : ''}`;

  const head = document.createElement('div');
  head.className = 'node-head';
  const content = document.createElement('p');
  content.className = 'node-content';
  content.textContent = node.content;
  head.append(content);
  if (node.status === 'done') {
    const badge = document.createElement('span');
    badge.className = 'tag-filter active';
    badge.textContent = '완료';
    head.append(badge);
  }
  card.append(head);

  const meta = document.createElement('p');
  meta.className = 'node-meta';
  meta.textContent = `${node.id} · ${node.deadline ?? '기한 없음'} · ${node.tags.join(', ') || '태그 없음'}`;
  card.append(meta);

  const divider = document.createElement('div');
  divider.className = 'node-divider';
  card.append(divider);

  const actions = document.createElement('div');
  actions.className = 'node-actions';
  if (node.status !== 'done') {
    actions.append(
      makeButton('완료하기', 'ghost-button', async () => {
        try {
          await post(`/api/nodes/${encodeURIComponent(node.id)}/done`);
          await loadGraph();
          toast('완료했어요.');
        } catch (error) {
          toast(error.message);
        }
      })
    );
  }
  if (node.status !== 'archived') {
    actions.append(
      makeButton('보관하기', 'ghost-button', async () => {
        try {
          await post(`/api/nodes/${encodeURIComponent(node.id)}/archive`);
          await loadGraph();
          toast('보관했어요.');
        } catch (error) {
          toast(error.message);
        }
      })
    );
  }
  actions.append(
    makeButton('관계 보기', 'ghost-button', async () => {
      try {
        const data = await api(`/api/relations/${encodeURIComponent(node.id)}`);
        const count = data.outgoing.length + data.incoming.length;
        toast(count === 0 ? '연결된 메모가 없어요.' : `관계 ${count}건을 찾았어요.`);
      } catch (error) {
        toast(error.message);
      }
    })
  );
  card.append(actions);

  const secretArea = document.createElement('div');
  card.append(secretArea);
  revealSecrets(node, secretArea);
  return card;
}

async function renderDefaultView() {
  const container = el('list');
  const nodes = visibleNodes();
  container.replaceChildren();
  if (nodes.length === 0) {
    container.append(emptyState());
    return;
  }
  for (const node of nodes) container.append(nodeCard(node));
}

async function renderBriefingView() {
  const container = el('list');
  container.replaceChildren();
  for (let i = 0; i < 3; i++) {
    const skeleton = document.createElement('div');
    skeleton.className = 'skeleton';
    container.append(skeleton);
  }
  try {
    const data = await api(`/api/briefing?tags=${encodeURIComponent(tagQuery())}`);
    const brief = document.createElement('div');
    brief.className = 'briefing';
    brief.textContent = data.markdown;
    container.replaceChildren(brief);
    const note = document.createElement('p');
    note.className = 'caption';
    note.textContent = data.cached
      ? '저장된 브리핑을 불러왔어요'
      : `${data.included}/${data.total}건을 반영했어요${data.omitted > 0 ? ` · ${data.omitted}건 생략` : ''}`;
    container.append(note);
  } catch (error) {
    container.replaceChildren();
    container.append(emptyState());
    toast(error.message);
  }
}

async function renderList() {
  if (state.mode === 'ai') await renderBriefingView();
  else await renderDefaultView();
}

function setMode(mode) {
  state.mode = mode;
  el('tab-default').classList.toggle('active', mode === 'default');
  el('tab-ai').classList.toggle('active', mode === 'ai');
  el('tab-default').setAttribute('aria-selected', String(mode === 'default'));
  el('tab-ai').setAttribute('aria-selected', String(mode === 'ai'));
  renderList();
}

function renderQuestions(questions) {
  const container = el('question-list');
  container.replaceChildren();
  state.answers.clear();
  for (const question of questions) {
    const block = document.createElement('div');
    block.className = 'question';
    const title = document.createElement('div');
    title.className = 'question-title';
    title.textContent = question.question;
    block.append(title);

    const options = document.createElement('div');
    options.className = 'option-grid';
    for (const option of question.options) {
      const button = makeButton(option, 'option', () => {
        for (const item of options.querySelectorAll('.option')) item.classList.remove('selected');
        button.classList.add('selected');
        state.answers.set(question.id, {
          option,
          free: container.querySelector(`[data-free="${question.id}"]`)?.value ?? '',
        });
      });
      options.append(button);
    }
    block.append(options);

    const free = document.createElement('input');
    free.className = 'free-text';
    free.dataset.free = question.id;
    free.placeholder = '직접 입력할 수도 있어요';
    free.addEventListener('input', () => {
      const current = state.answers.get(question.id) ?? { option: '', free: '' };
      state.answers.set(question.id, { ...current, free: free.value });
    });
    block.append(free);
    container.append(block);
  }
  el('question-card').classList.remove('hidden');
  el('diff-card').classList.add('hidden');
}

function collectAnswers() {
  return [...state.answers.entries()].map(([id, value]) => ({
    id,
    answer: value.free.trim() || value.option || '',
  }));
}

function showDiff(data) {
  state.draftId = data.draftId;
  el('masked-note').textContent = data.maskedText ?? '';
  const list = el('diff-list');
  list.replaceChildren();
  for (const line of data.diff ?? []) {
    const item = document.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  const warning = el('warning-note');
  warning.textContent = (data.warnings ?? []).join(' · ');
  warning.classList.toggle('hidden', (data.warnings ?? []).length === 0);
  el('question-card').classList.add('hidden');
  el('diff-card').classList.remove('hidden');
}

async function preview(text, payload) {
  try {
    const data = await post('/api/memo/preview', { text, ...payload });
    if (data.status === 'awaiting_answers' && data.questions.length > 0) {
      renderQuestions(data.questions);
      return;
    }
    if (data.status === 'need_clarification') {
      toast(data.reason ?? '조금 더 구체적으로 적어 주세요.');
      return;
    }
    showDiff(data);
  } catch (error) {
    toast(error.message);
  }
}

el('submit-button').addEventListener('click', async () => {
  const text = el('memo-input').value.trim();
  if (!text) {
    toast('메모를 적어 주세요.');
    return;
  }
  await busy(el('submit-button'), async () => {
    await preview(text, { quick: el('quick-input').checked });
  });
});

el('answer-button').addEventListener('click', async () => {
  await busy(el('answer-button'), async () => {
    try {
      const data = await post('/api/memo/preview', {
        draftId: state.draftId,
        answers: collectAnswers(),
      });
      showDiff(data);
    } catch (error) {
      toast(error.message);
    }
  });
});

el('skip-button').addEventListener('click', async () => {
  await busy(el('skip-button'), async () => {
    try {
      const data = await post('/api/memo/preview', {
        draftId: state.draftId,
        answers: collectAnswers(),
      });
      showDiff(data);
    } catch (error) {
      toast(error.message);
    }
  });
});

el('approve-button').addEventListener('click', async () => {
  await busy(el('approve-button'), async () => {
    try {
      await post('/api/memo/approve', { draftId: state.draftId });
      el('diff-card').classList.add('hidden');
      el('memo-input').value = '';
      await loadGraph();
      toast('저장했어요.');
    } catch (error) {
      toast(error.message);
    }
  });
});

el('close-diff-button').addEventListener('click', () => {
  el('diff-card').classList.add('hidden');
});

el('undo-button').addEventListener('click', async () => {
  await busy(el('undo-button'), async () => {
    try {
      await post('/api/undo');
      await loadGraph();
      toast('직전 변경을 되돌렸어요.');
    } catch (error) {
      toast(error.message);
    }
  });
});

el('tab-default').addEventListener('click', () => setMode('default'));
el('tab-ai').addEventListener('click', () => setMode('ai'));

loadGraph().catch((error) => toast(error.message));
