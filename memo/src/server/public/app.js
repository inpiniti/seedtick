const state = {
  graph: null,
  tree: [],
  selectedCategory: null,
  collapsed: new Set(),
  mode: 'default',
  search: '',
  draftId: null,
  questions: [],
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
  if (!response.ok)
    throw new Error(data.error || '잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.');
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

function makeButton(label, className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

async function loadAll() {
  const [graphData, categoryData] = await Promise.all([api('/api/graph'), api('/api/categories')]);
  state.graph = graphData.graph;
  state.tree = categoryData.tree;
  renderTree();
  renderManage();
  await renderList();
}

function renderTree() {
  const container = el('category-tree');
  container.replaceChildren();
  const all = makeButton('전체 지식', 'tree-button', () => selectCategory(null));
  all.classList.toggle('selected', state.selectedCategory === null);
  container.append(all);

  const append = (nodes, depth) => {
    for (const node of nodes) {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = `${depth * 12}px`;
      if (node.children.length > 0) {
        const caret = makeButton(state.collapsed.has(node.id) ? '›' : '⌄', 'caret', () => {
          if (state.collapsed.has(node.id)) state.collapsed.delete(node.id);
          else state.collapsed.add(node.id);
          renderTree();
        });
        row.append(caret);
      }
      const button = makeButton(node.name, 'tree-button', () => selectCategory(node.id));
      button.classList.toggle('selected', state.selectedCategory === node.id);
      row.append(button);
      const count = document.createElement('span');
      count.className = 'tree-count';
      count.textContent = String(node.total);
      row.append(count);
      container.append(row);
      if (!state.collapsed.has(node.id)) append(node.children, depth + 1);
    }
  };
  append(state.tree, 0);
}

function selectCategory(id) {
  state.selectedCategory = id;
  state.search = '';
  el('search-input').value = '';
  const name = id
    ? Object.values(state.graph.categories).find((category) => category.id === id)?.name
    : null;
  el('view-title').textContent = name ? `${name} 지식` : '내 지식';
  el('view-subtitle').textContent = name
    ? '하위 카테고리까지 함께 보여드려요'
    : '카테고리를 고르거나 메모를 적어 보세요';
  renderTree();
  renderList();
}

function breadcrumbOf(node) {
  const names = [];
  const seen = new Set();
  let current = state.graph.categories[node.categoryIds.at(-1)];
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? state.graph.categories[current.parentId] : null;
  }
  return names.join(' > ') || '미분류';
}

function visibleNodes() {
  const nodes = Object.values(state.graph.nodes).filter((node) => node.status !== 'archived');
  if (state.selectedCategory) {
    const ids = new Set([state.selectedCategory]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const category of Object.values(state.graph.categories)) {
        if (category.parentId && ids.has(category.parentId) && !ids.has(category.id)) {
          ids.add(category.id);
          changed = true;
        }
      }
    }
    return nodes.filter((node) => node.categoryIds.some((id) => ids.has(id)));
  }
  if (state.search) {
    const query = state.search.toLowerCase();
    return nodes.filter(
      (node) =>
        node.title.toLowerCase().includes(query) ||
        node.summary.toLowerCase().includes(query) ||
        node.content.toLowerCase().includes(query) ||
        node.tags.some((tag) => tag.toLowerCase().includes(query))
    );
  }
  return nodes;
}

function emptyState() {
  const box = document.createElement('div');
  box.className = 'empty-state';
  const emoji = document.createElement('div');
  emoji.className = 'emoji';
  emoji.textContent = state.search ? '🔎' : '📭';
  const title = document.createElement('h3');
  title.textContent = state.search ? '찾는 지식이 없어요' : '아직 지식이 없어요';
  const description = document.createElement('p');
  description.textContent = state.search
    ? '다른 단어로 검색해 보세요'
    : '첫 메모를 남기면 카테고리가 함께 자라요';
  box.append(emoji, title, description);
  return box;
}

function revealArea(node, container) {
  container.replaceChildren();
  const refs = [...new Set(node.content.match(/@secret_\d+/g) ?? [])];
  if (refs.length === 0) return;
  const button = makeButton(
    state.revealed.has(node.id) ? '민감 정보 다시 가리기' : '민감 정보 보기',
    'ghost-button',
    () => {
      if (state.revealed.has(node.id)) state.revealed.delete(node.id);
      else state.revealed.add(node.id);
      revealArea(node, container);
    }
  );
  container.append(button);
  if (state.revealed.has(node.id)) {
    for (const ref of refs) {
      api(`/api/secret/${encodeURIComponent(ref)}`)
        .then((data) => {
          const value = document.createElement('div');
          value.className = 'secret-value';
          value.textContent = `${ref} = ${data.value}`;
          container.append(value);
        })
        .catch((error) => toast(error.message));
    }
  }
}

function knowledgeCard(node) {
  const card = document.createElement('article');
  card.className = 'knowledge-card';
  const head = document.createElement('div');
  head.className = 'card-head';
  const title = document.createElement('h3');
  title.className = 'card-title';
  title.textContent = node.title || node.content.split('\n')[0];
  const badge = document.createElement('span');
  badge.className = `badge${node.kind === 'task' ? ' task' : ''}`;
  badge.textContent =
    node.kind === 'task' ? (node.status === 'done' ? '완료한 할일' : '할일') : '지식';
  head.append(title, badge);
  card.append(head);

  const crumb = document.createElement('p');
  crumb.className = 'breadcrumb';
  crumb.textContent = breadcrumbOf(node);
  card.append(crumb);

  if (node.summary && node.summary !== node.content) {
    const summary = document.createElement('p');
    summary.className = 'summary';
    summary.textContent = node.summary;
    card.append(summary);
  }

  const tags = document.createElement('div');
  tags.className = 'tags';
  for (const tag of node.tags) {
    const chip = document.createElement('span');
    chip.className = 'tag';
    chip.textContent = `#${tag}`;
    tags.append(chip);
  }
  card.append(tags);

  const divider = document.createElement('div');
  divider.className = 'divider';
  card.append(divider);

  const actions = document.createElement('div');
  actions.className = 'actions';
  if (node.kind === 'task' && node.status !== 'done') {
    actions.append(
      makeButton('완료하기', 'ghost-button', async () => {
        await post(`/api/nodes/${encodeURIComponent(node.id)}/done`);
        toast('완료했어요.');
        await loadAll();
      })
    );
  }
  actions.append(
    makeButton(
      node.kind === 'note' ? '할일로 바꾸기' : '지식으로 바꾸기',
      'ghost-button',
      async () => {
        const kind = node.kind === 'note' ? 'task' : 'note';
        await post(`/api/nodes/${encodeURIComponent(node.id)}/classify`, { kind });
        toast(kind === 'note' ? '지식으로 바꿨어요.' : '할일로 바꿨어요.');
        await loadAll();
      }
    )
  );

  const mergeWrap = document.createElement('div');
  const openMerge = makeButton('지식 병합', 'ghost-button', () => {
    if (mergeWrap.childElementCount > 0) {
      mergeWrap.replaceChildren();
      return;
    }
    const input = document.createElement('textarea');
    input.rows = 2;
    input.placeholder = '이 지식에 이어 붙일 내용';
    const send = makeButton('여기에 병합하기', 'ghost-button', async () => {
      const content = input.value.trim();
      if (!content) return toast('병합할 내용을 적어 주세요.');
      await post(`/api/nodes/${encodeURIComponent(node.id)}/merge`, { content });
      toast('기존 지식에 병합했어요.');
      await loadAll();
    });
    mergeWrap.append(input, send);
  });
  actions.append(openMerge);
  actions.append(
    makeButton('보관하기', 'ghost-button', async () => {
      await post(`/api/nodes/${encodeURIComponent(node.id)}/archive`);
      toast('보관했어요.');
      await loadAll();
    })
  );
  card.append(actions, mergeWrap);

  const secretArea = document.createElement('div');
  card.append(secretArea);
  revealArea(node, secretArea);
  return card;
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
    const data = await api('/api/briefing');
    const brief = document.createElement('div');
    brief.className = 'briefing';
    brief.textContent = data.markdown;
    container.replaceChildren(brief);
    const note = document.createElement('p');
    note.className = 'caption';
    note.textContent = data.cached
      ? '저장된 브리핑을 불러왔어요'
      : `${data.included}/${data.total}건 반영`;
    container.append(note);
  } catch (error) {
    container.replaceChildren();
    container.append(emptyState());
    toast(error.message);
  }
}

async function renderList() {
  el('list').replaceChildren();
  if (state.mode === 'ai') return renderBriefingView();
  const nodes = visibleNodes().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (nodes.length === 0) {
    el('list').append(emptyState());
    return;
  }
  for (const node of nodes) el('list').append(knowledgeCard(node));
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
        const free = container.querySelector(`[data-free="${question.id}"]`);
        state.answers.set(question.id, { option, free: free ? free.value : '' });
      });
      options.append(button);
    }
    block.append(options);
    const free = document.createElement('input');
    free.type = 'text';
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
  const similarArea = el('similar-area');
  const similarList = el('similar-list');
  similarList.replaceChildren();
  for (const item of data.similar ?? []) {
    similarList.append(
      makeButton(`${item.title} (${item.score.toFixed(2)})`, 'similar-button', () => {
        post('/api/memo/preview', { draftId: state.draftId, mergeInto: item.id })
          .then(showDiff)
          .catch((error) => toast(error.message));
      })
    );
  }
  similarArea.classList.toggle('hidden', (data.similar ?? []).length === 0);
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
    if (data.status === 'need_clarification')
      return toast(data.reason ?? '조금 더 구체적으로 적어 주세요.');
    showDiff(data);
  } catch (error) {
    toast(error.message);
  }
}

function renderManage() {
  const container = el('manage-list');
  container.replaceChildren();
  for (const category of Object.values(state.graph.categories)) {
    const row = document.createElement('div');
    row.className = 'manage-item';
    const name = document.createElement('span');
    name.textContent = `${category.name} (${category.id})`;
    row.append(name);
    row.append(
      makeButton('이름 바꾸기', 'ghost-button', async () => {
        const next = window.prompt('새 이름', category.name);
        if (!next) return;
        await post('/api/categories', { type: 'rename', name: category.name, into: next });
        await loadAll();
      })
    );
    row.append(
      makeButton('삭제', 'ghost-button', async () => {
        await post('/api/categories', { type: 'remove', name: category.name });
        toast('카테고리를 없앴어요.');
        await loadAll();
      })
    );
    container.append(row);
  }
}

el('submit-button').addEventListener('click', async () => {
  const text = el('memo-input').value.trim();
  if (!text) return toast('메모를 적어 주세요.');
  await busy(el('submit-button'), () => preview(text, { quick: el('quick-input').checked }));
});

el('answer-button').addEventListener('click', async () => {
  await busy(el('answer-button'), () =>
    post('/api/memo/preview', {
      draftId: state.draftId,
      answers: [...state.answers.entries()].map(([id, value]) => ({
        id,
        answer: value.free.trim() || value.option || '',
      })),
    })
      .then(showDiff)
      .catch((error) => toast(error.message))
  );
});

el('skip-button').addEventListener('click', async () => {
  await busy(el('skip-button'), () =>
    post('/api/memo/preview', { draftId: state.draftId })
      .then(showDiff)
      .catch((error) => toast(error.message))
  );
});

el('approve-button').addEventListener('click', async () => {
  await busy(el('approve-button'), async () => {
    try {
      await post('/api/memo/approve', { draftId: state.draftId });
      el('diff-card').classList.add('hidden');
      el('memo-input').value = '';
      await loadAll();
      toast('저장했어요.');
    } catch (error) {
      toast(error.message);
    }
  });
});

el('close-diff-button').addEventListener('click', () => el('diff-card').classList.add('hidden'));

el('undo-button').addEventListener('click', async () => {
  await busy(el('undo-button'), async () => {
    try {
      await post('/api/undo');
      await loadAll();
      toast('직전 변경을 되돌렸어요.');
    } catch (error) {
      toast(error.message);
    }
  });
});

el('sidebar-toggle').addEventListener('click', () => {
  const sidebar = document.querySelector('.sidebar');
  sidebar.classList.toggle('collapsed');
  el('sidebar-toggle').textContent = sidebar.classList.contains('collapsed') ? '›' : '‹';
});

el('search-input').addEventListener('input', (event) => {
  state.search = event.target.value.trim();
  if (state.search) selectCategory(null);
  else renderList();
});

el('tab-default').addEventListener('click', () => {
  state.mode = 'default';
  el('tab-default').classList.add('active');
  el('tab-ai').classList.remove('active');
  el('tab-default').setAttribute('aria-selected', 'true');
  el('tab-ai').setAttribute('aria-selected', 'false');
  renderList();
});

el('tab-ai').addEventListener('click', () => {
  state.mode = 'ai';
  el('tab-ai').classList.add('active');
  el('tab-default').classList.remove('active');
  el('tab-ai').setAttribute('aria-selected', 'true');
  el('tab-default').setAttribute('aria-selected', 'false');
  renderList();
});

el('tree-manage').addEventListener('click', () => el('manage-card').classList.toggle('hidden'));
el('category-add').addEventListener('click', async () => {
  const name = el('category-name').value.trim();
  if (!name) return toast('카테고리 이름을 적어 주세요.');
  await post('/api/categories', {
    type: 'add',
    name,
    parentId: el('category-parent').value.trim() || null,
  });
  el('category-name').value = '';
  await loadAll();
  toast('카테고리를 만들었어요.');
});

loadAll().catch((error) => toast(error.message));
