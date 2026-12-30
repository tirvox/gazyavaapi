const columns = [
  ['user', 'Пользователь', 'user'],
  ['model', 'Модель запроса', 'models'],
  ['provider', 'Провайдер', 'providers'],
  ['key', 'Аккаунт / ключ', 'keys'],
  ['target', 'Модель провайдера', 'models'],
];

function graph() {
  const groups = Object.fromEntries(columns.map(([kind]) => [kind, new Map()]));
  const nodes = [],
    edges = new Map();
  function node(kind, id, name, fields = {}) {
    const group = groups[kind];
    if (!group.has(id)) {
      const item = { kind, id, name, index: nodes.length, count: 0, ...fields };
      nodes.push(item);
      group.set(id, item);
      if (kind === 'provider') item.keys = [];
      if (kind === 'key') groups.provider.get(item.provider).keys.push(item);
    }
    return group.get(id);
  }
  function link(from, to, hot = false) {
    const id = `${from.index}:${to.index}`;
    if (!edges.has(id)) edges.set(id, { from, to, hot });
    if (hot) {
      from.hot = to.hot = true;
      edges.get(id).hot = true;
    }
  }
  return { groups, nodes, edges, node, link };
}

// Old log rows only have display names and the last four characters of a credential.
// Join them to an ID only when that match is unambiguous within this selection.
function resolveAttempts(requests) {
  const attempts = requests.map((r) => JSON.parse(r.attempts));
  const ids = new Map();
  function remember(label, id) {
    if (id) ids.set(label, ids.has(label) && ids.get(label) !== id ? null : id);
  }
  for (const list of attempts)
    for (const a of list) {
      a.providerLabel = JSON.stringify([a.provider]);
      a.keyLabel = JSON.stringify([a.provider, a.key, a.hint]);
      remember(a.providerLabel, a.providerId);
      remember(a.keyLabel, a.keyId);
    }
  for (const list of attempts)
    for (const a of list) {
      a.providerId ??= ids.get(a.providerLabel) ?? a.providerLabel;
      a.keyId ??= (ids.get(a.providerLabel) && ids.get(a.keyLabel)) || a.keyLabel;
    }
  return attempts;
}

// The log is newest first. A retry contributes an edge but never counts as a second request.
export function requestGraph(requests) {
  const g = graph();
  const resolved = resolveAttempts(requests);
  for (const [index, r] of requests.entries()) {
    const user = g.node('user', r.owner, r.login);
    const model = g.node('model', r.model, r.model);
    const visited = new Set([user, model]);
    g.link(user, model, r === requests[0]);
    const attempts = resolved[index];
    // Prefer the last attempt's outcome for a provider that handled more than one key.
    for (const a of attempts.reverse()) {
      const hot = r === requests[0] && a === attempts[0];
      const provider = a.providerId;
      const key = a.keyId;
      const issue = a.issue || (a === attempts[0] && r.status !== 200 ? `HTTP ${r.status}` : '');
      const result = { request: r, state: issue ? 'bad' : 'ok', info: issue || `HTTP ${a.status}` };
      const p = g.node('provider', provider, a.provider, result);
      const k = g.node('key', key, a.key, { ...result, provider, hint: a.hint });
      const target = g.node('target', a.model, a.model, { request: r });
      for (const item of [p, k, target]) visited.add(item);
      g.link(model, p, hot);
      g.link(p, k, hot);
      g.link(k, target, hot);
    }
    for (const item of visited) item.count++;
  }
  return g;
}

function keyState(p, k) {
  if (!p.enabled || !k.enabled) return 'off';
  if (k.available * 1000 > Date.now()) return 'paused';
  return 'ok';
}
function mappings(p) {
  const models = new Set(p.models);
  return p.models.map((id) => ({ id, model: id })).concat(p.aliases.filter((a) => models.has(a.model)));
}
export function configGraph(users, providers, model = '') {
  const g = graph();
  // Keep the same exact-ID precedence as the gateway. Paused keys still reserve their model IDs.
  const direct = new Set(
    providers.filter((p) => p.enabled && p.keys.some((k) => k.enabled)).flatMap((p) => p.models)
  );
  const available = new Set();
  for (const p of providers) {
    const paths = mappings(p).filter(
      (a) => (!model || model === a.id) && (a.id === a.model || !direct.has(a.id))
    );
    if (model && !paths.length) continue;
    const states = p.keys.map((k) => keyState(p, k));
    const state = !p.enabled
      ? 'off'
      : !p.models.length
        ? 'bad'
        : states.includes('ok')
          ? 'ok'
          : states.includes('paused')
            ? 'paused'
            : 'bad';
    const provider = g.node('provider', p.id, p.name, { state, info: `Приоритет ${p.priority}` });
    for (const [i, k] of p.keys.entries()) {
      const key = g.node('key', k.id, k.label, {
        provider: p.id,
        hint: k.hint,
        state: states[i],
        info: states[i] === 'paused' ? k.issue : '',
      });
      g.link(provider, key);
    }
    for (const a of paths) {
      const input = g.node('model', a.id, a.id);
      const target = g.node('target', a.model, a.model);
      g.link(input, provider);
      if (state === 'ok' || state === 'paused') available.add(a.id);
      for (const key of provider.keys) g.link(key, target);
    }
  }
  for (const u of users) {
    const user = g.node('user', u.id, u.login, { state: u.enabled ? 'ok' : 'off' });
    if (u.enabled) for (const id of available) g.link(user, g.groups.model.get(id));
  }
  return g;
}

function draw(grid, g) {
  if (!grid.isConnected) return;
  const origin = grid.getBoundingClientRect();
  const positions = [];
  for (const el of grid.querySelectorAll('[data-node]')) {
    const box = el.getBoundingClientRect();
    positions[el.dataset.node] = {
      left: box.left - origin.left + 1,
      right: box.right - origin.left - 1,
      y: box.top + box.height / 2 - origin.top,
    };
  }
  const points = new Map(),
    paths = [];
  const stacks = grid.querySelectorAll('.rm-stack');
  const bends = {
    model: stacks[1].parentElement.getBoundingClientRect().bottom - origin.top + 13,
    key: stacks[3].parentElement.getBoundingClientRect().bottom - origin.top + 13,
  };
  for (const { from, to, hot } of [...g.edges.values()].sort((a, b) => Number(a.hot) - Number(b.hot))) {
    const { right: x, y } = positions[from.index],
      { left: end, y: ey } = positions[to.index];
    const mid = (x + end) / 2;
    const bend = bends[from.kind];
    const d =
      end > x
        ? `M${x},${y} C${mid},${y} ${mid},${ey} ${end},${ey}`
        : `M${x},${y} q13,0 13,12 V${bend - 8} q0,8 -8,8 H16 q-8,0 -8,8 V${ey - 10} Q8,${ey} ${end},${ey}`;
    const muted = [from, to].some((n) => n.state === 'off');
    paths.push(`<path d="${d}" class="${hot ? 'hot' : muted ? 'muted' : ''}"/>`);
    for (const pos of [
      [x, y],
      [end, ey],
    ])
      points.set(pos.join(), `<circle cx="${pos[0]}" cy="${pos[1]}" r="2.8" class="${hot ? 'hot' : ''}"/>`);
  }
  grid.querySelector('.rm-wires').innerHTML = paths.join('') + [...points.values()].join('');
}

const status = { ok: 'Доступен', bad: 'Ошибка', paused: 'Пауза', off: 'Отключён' };
function diagram(g, { icon, esc }) {
  const item = (n, symbol) => {
    const filter = n.kind === 'user' || n.kind === 'model';
    const action = filter
      ? 'Фильтровать'
      : n.request
        ? 'Открыть маршрут'
        : n.kind === 'target'
          ? ''
          : 'Перейти к провайдеру';
    const tag = action ? 'button' : 'div';
    const mask = n.kind === 'key' ? '••••' + n.hint : '';
    const label = [
      n.name,
      mask,
      !n.request && status[n.state],
      n.info,
      n.count && `Запросов: ${n.count}`,
      action,
    ]
      .filter(Boolean)
      .join(' · ');
    return `<${tag} class="rm-node ${n.kind} ${n.state || ''} ${n.hot ? 'hot' : ''}" data-node="${n.index}" title="${esc(label)}" aria-label="${esc(label)}">
      ${icon(symbol)}<span><b>${esc(n.name)}</b>${mask ? `<code>${esc(mask)}</code>` : ''}</span>
      ${n.count ? `<strong>${n.count}</strong>` : ''}${n.state ? `<i class="rm-dot ${n.state}"></i>` : ''}</${tag}>`;
  };
  const providers = [...g.groups.provider.values()];
  const cols = columns.map(([kind, title, symbol]) => {
    const grouped = kind === 'provider' || kind === 'key';
    const contents = grouped
      ? providers
          .map((p) => {
            const children =
              kind === 'provider'
                ? item(p, symbol)
                : p.keys.map((n) => item(n, symbol)).join('') ||
                  `<button class="rm-node missing" data-provider="${esc(p.id)}">${icon('plus')}Добавить ключ</button>`;
            return `<div class="rm-group" data-size="${p.keys.length || 1}">${children}</div>`;
          })
          .join('')
      : [...g.groups[kind].values()].map((n) => item(n, symbol)).join('');
    return `<div class="rm-col"><h3>${title}</h3><div class="rm-stack">${contents || '<small>Нет моделей</small>'}</div></div>`;
  });
  return `<div class="rm-grid"><svg class="rm-wires" aria-hidden="true"></svg>${cols.join('')}</div>`;
}

function sizeGrid(grid, g) {
  const rows = [...g.groups.provider.values()].reduce((sum, p) => sum + Math.max(1, p.keys.length), 0);
  const counts = [g.groups.user.size, g.groups.model.size, rows, rows, g.groups.target.size];
  const common = Math.min(6, Math.max(...counts));
  grid.style.setProperty('--key-rows', rows);
  grid
    .querySelectorAll('.rm-stack')
    .forEach((stack, i) => stack.style.setProperty('--rows', Math.max(common, counts[i])));
  for (const el of grid.querySelectorAll('.rm-group')) el.style.flexGrow = el.dataset.size;
}

export function mountRouteMap(root, ui) {
  const { esc, icon, api } = ui;
  const find = (selector) => root.querySelector(selector);
  let mode = 'requests',
    user = '',
    model = '',
    expanded = false;
  let history = [],
    config,
    current,
    latest,
    pending = false,
    disposed = false;
  const observer = new ResizeObserver(([entry]) => draw(entry.target, current));
  root.innerHTML = `<div class="rm-bar"><h2>${icon('routes')}Карта маршрутов</h2>
    <div class="row periods"><button data-mode="requests">Запросы</button><button data-mode="config">Схема</button></div>
    <div class="rm-filters"><select aria-label="Фильтр по пользователю" data-filter="user"></select><select aria-label="Фильтр по модели" data-filter="model"></select></div>
    <button class="ico" data-expand title="Развернуть карту" aria-label="Развернуть карту">${icon('expand')}</button></div>
    <div class="rm-message" role="status"></div><div class="rm-view"><p>Загрузка маршрутов…</p></div><div class="rm-foot"></div>`;
  const view = find('.rm-view');
  function options(kind, label, values, selected) {
    const select = find(`[data-filter="${kind}"]`);
    select.innerHTML =
      `<option value="">${label}</option>` +
      [...values].map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
    select.value = selected;
    select.disabled = select.options.length === 1;
  }
  function render(resetScroll = false) {
    const live = mode === 'requests';
    const users = live
      ? new Map(history.map((r) => [r.owner, r.login]))
      : new Map(config.users.map((u) => [u.id, u.login]));
    if (!users.has(user)) user = '';
    const records = history.filter((r) => !user || user === r.owner);
    const models = new Set(
      live ? records.map((r) => r.model) : config.providers.flatMap((p) => mappings(p).map((a) => a.id))
    );
    if (!models.has(model)) model = '';
    const auto = !live && models.size > 20;
    const selected =
      model || (auto ? history.find((r) => models.has(r.model))?.model || models.values().next().value : '');
    options('user', 'Все пользователи', users, user);
    options(
      'model',
      auto ? 'Автовыбор модели' : 'Все модели',
      [...models].sort().map((m) => [m, m]),
      model
    );
    for (const btn of root.querySelectorAll('.rm-bar [data-mode]')) {
      btn.classList.toggle('selected', btn.dataset.mode === mode);
      btn.setAttribute('aria-pressed', btn.dataset.mode === mode);
    }
    const matches = records.filter((r) => !selected || selected === r.model);
    latest = live && matches[0];
    current = live
      ? requestGraph(matches)
      : configGraph(
          config.users.filter((u) => !user || u.id === user),
          config.providers,
          selected
        );
    observer.disconnect();
    const { scrollTop, scrollLeft } = view;
    if (!current.groups.provider.size) {
      view.innerHTML = `<div class="empty">${icon('routes')}<b>${live ? 'Запросов пока нет' : 'Здесь появятся маршруты'}</b>
        <p>${live ? 'После первого запроса здесь будет виден его путь.' : 'Добавьте провайдера, его ключи и модели.'}</p>
        ${live ? '<button data-mode="config">Посмотреть схему</button>' : '<a class="btn" href="#providers">Добавить провайдера →</a>'}</div>`;
      find('.rm-foot').innerHTML = '';
      return;
    }
    view.innerHTML = diagram(current, ui);
    const grid = find('.rm-grid');
    sizeGrid(grid, current);
    observer.observe(grid);
    view.scrollTo(resetScroll ? 0 : scrollLeft, resetScroll ? 0 : scrollTop);
    const legend = live
      ? [
          ['ok', 'Успех'],
          ['bad', 'Ошибка'],
        ]
      : Object.entries(status);
    find('.rm-foot').innerHTML =
      `<div class="rm-legend">${legend.map(([s, label]) => `<span><i class="rm-dot ${s}"></i>${label}</span>`).join('')}
      ${live ? `<span><b>#</b> Запросы из последних 50</span><span><i class="rm-sample"></i>Последний маршрут</span>` : ''}</div>
      ${live ? `<button class="rm-latest" data-latest title="Показать все попытки"><span>${esc(latest.login)} → ${esc(latest.model)}</span><b class="${latest.status === 200 ? 'ok' : 'bad'}">HTTP ${esc(latest.status)}</b>${icon('arrow')}</button>` : '<a href="#providers">Настроить провайдеров →</a>'}`;
  }
  let autoConfig = false;
  async function load(next, initial = false) {
    if (pending || disposed) return;
    pending = true;
    try {
      if (next === 'requests') {
        const requests = await api('history?all=1');
        if (disposed) return;
        find('.rm-message').textContent = '';
        if (
          current &&
          mode === 'requests' &&
          requests.length === history.length &&
          requests.every((r, i) => r.id === history[i].id)
        )
          return;
        if (initial && config && !requests.length) return;
        history = requests;
        if (initial && !history.length) next = 'config';
      }
      if (next === 'config') config = await api('route-config');
      if (disposed) return;
      autoConfig = initial && next === 'config';
      const switching = mode !== next;
      if (switching) user = model = '';
      mode = next;
      find('.rm-message').textContent = '';
      render(switching);
    } catch (e) {
      if (!disposed) {
        find('.rm-message').textContent = e.message;
        if (!current) view.innerHTML = '<div class="empty"><button data-retry>Повторить</button></div>';
      }
    } finally {
      pending = false;
    }
  }
  function expand(value) {
    expanded = value;
    root.classList.toggle('rm-expanded', expanded);
    const btn = find('[data-expand]');
    btn.innerHTML = icon(expanded ? 'shrink' : 'expand');
    btn.title = expanded ? 'Свернуть карту' : 'Развернуть карту';
    btn.setAttribute('aria-label', btn.title);
    for (const sibling of document.querySelectorAll('aside,header,article > :not(.route-map)'))
      sibling.inert = expanded;
    btn.focus({ preventScroll: true });
  }
  root.onchange = (e) => {
    if (e.target.dataset.filter === 'user') user = e.target.value;
    else model = e.target.value;
    render(true);
  };
  root.onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const data = btn.dataset;
    if ('expand' in data) return expand(!expanded);
    if ('retry' in data) return load('requests', true);
    if (data.mode) return load(data.mode);
    if ('latest' in data) return ui.showRoute(latest);
    if (data.provider) return ui.openProvider(data.provider);
    const item = current.nodes[data.node];
    if (item.kind === 'user') user = user === item.id ? '' : item.id;
    else if (item.kind === 'model') model = model === item.id ? '' : item.id;
    else if (item.request) return ui.showRoute(item.request);
    else return ui.openProvider(item.provider || item.id);
    render(true);
  };
  function escape(e) {
    if (e.key === 'Escape' && expanded && !document.querySelector('dialog[open]')) expand(false);
  }
  document.addEventListener('keydown', escape);
  load('requests', true);
  const timer = setInterval(() => {
    if ((mode === 'requests' || autoConfig) && !document.hidden && !document.querySelector('dialog[open]'))
      load('requests', autoConfig);
  }, 15000);
  return () => {
    disposed = true;
    if (expanded) expand(false);
    clearInterval(timer);
    observer.disconnect();
    document.removeEventListener('keydown', escape);
  };
}
