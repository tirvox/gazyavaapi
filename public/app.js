import { mountRouteMap } from './route-map.js';

const $ = (s, el = document) => el.querySelector(s);
const root = $('#root'),
  modal = $('dialog'),
  toast = $('#toast');
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const svg = {
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  models: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  keys: 'M14 13a6 6 0 1 0-3-3L2 19v3h4v-3h3v-2h2zM16 7h.1',
  requests: 'M4 3v17h17M8 14l4-5 4 3 5-7',
  stats: 'M4 20v-6m5 6V4m6 16V9m5 11V6',
  providers: 'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h1m-1 11h1',
  members:
    'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M9 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8M17 3a4 4 0 0 1 0 8m0 3q5 1 5 7',
  balance: 'M19 8V4H5a2 2 0 0 0 0 4h16v12H5a2 2 0 0 1-2-2V6m18 6h-6v4h6',
  user: 'M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8M4 21a8 7 0 0 1 16 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  eye: 'M2 12q10-16 20 0-10 16-20 0m7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  plus: 'M5 12h14M12 5v14',
  close: 'm6 6 12 12M6 18 18 6',
  copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
  menu: 'M3 6h18M3 12h18M3 18h18',
  theme:
    'M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10M12 2v1m0 18v1M2 12h1m18 0h1M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  logout: 'M11 4H4v16h7m-1-8h11m-5-5 5 5-5 5',
  refresh: 'M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2',
  pulse: 'M2 12h5l3-9 4 18 3-9h5',
  check: 'M4 12l5 5L20 6',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1m2 5a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  trash: 'M3 6h18m-16 0 1 15h12l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  edit: 'm4 16 13-13 4 4L8 20l-5 1zM14 6l4 4',
  routes: 'M3 4h7v6H3zM14 14h7v6h-7zM6 10v7h8M10 7h8v7',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  shrink: 'M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5',
};
const icon = (name) =>
  `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path d="${svg[name]}"/></svg>`;
const brand = `<div class="brand"><img alt="" src="/favicon.svg"><b>Gazyava<span>API</span></b></div>`;
const button = (action, label, symbol = '', cls = '', id = '') =>
  `<button type="button" data-a="${action}" data-id="${esc(id)}" class="${cls}">${symbol ? icon(symbol) : ''}${esc(label)}</button>`;
const ib = (action, label, symbol, id = '') =>
  `<button type="button" title="${esc(label)}" aria-label="${esc(label)}" class="ico" data-a="${action}" data-id="${esc(id)}">${icon(symbol)}</button>`;
const copy = (v) => ib('copy', 'Скопировать', 'copy', v);
const num = (n) => Number(n || 0).toLocaleString('ru-RU');
const date = (t) =>
  t ? new Date(t * 1000).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const cell = (a, b) => `<b>${esc(a)}</b><small>${esc(b)}</small>`;
const tag = (label, ok = true) => `<span class="tag ${ok ? 'green' : 'gray'}">${esc(label)}</span>`;
const table = (head, rows) =>
  `<div class="scroll"><table><thead><tr>${head.map((s) => `<th>${s}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const empty = (symbol, title, desc) =>
  `<div class="empty">${icon(symbol)}<b>${esc(title)}</b><p>${esc(desc)}</p></div>`;
const panel = (title, symbol, content, action = '') =>
  `<section><div class="row heading"><h2>${icon(symbol)}${esc(title)}</h2>${action}</div>${content}</section>`;
const input = (name, label, value = '', attr = '') =>
  `<label>${label}<input name="${name}" value="${esc(value)}" ${attr} required></label>`;
const check = (name, label, v) =>
  `<label class="row check"><input type="checkbox" name="${name}" ${v ? 'checked' : ''}>${label}</label>`;
const apiURL = location.origin + '/v1';
let timeout,
  session,
  state,
  page,
  detail,
  sequence = 0,
  period = 7,
  search = '';
function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(timeout);
  timeout = setTimeout(() => (toast.hidden = true), 3800);
}
function failure(e) {
  const node = $('.error', modal.open ? modal : root);
  if (node) node.textContent = e.message;
  else notify(e.message);
}
async function api(path, data) {
  const response = await fetch(
    '/api/' + path,
    data === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  );
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    if (response.status === 401 && session?.user) {
      modal.close();
      await boot();
    }
    throw new Error(result?.error?.message || 'Нет ответа Worker. Проверьте подключение.');
  }
  return result;
}
function login(mode = 'login') {
  const setup = mode === 'setup',
    signup = mode !== 'login';
  root.innerHTML = `<main class="auth"><div class="auth-top">${brand}</div><div class="auth-box">
    <h1>${setup ? 'Настройка администратора' : signup ? 'Создать аккаунт' : 'Вход в кабинет'}</h1>
    <p>${setup ? 'Активируйте аккаунт владельца один раз.' : signup ? 'Введите код от администратора.' : 'Управляйте моделями и ключами API.'}</p>
    <div class="switch">${button('login', 'Вход', '', !signup ? 'selected' : '')}${button('register', 'Регистрация', '', signup && !setup ? 'selected' : '')}</div>
    <form id="auth"><label>Логин<div class="with-icon">${icon('user')}<input name="login" autocomplete="username" placeholder="Ваш логин" minlength="3" maxlength="32" required ${setup ? 'value="tirvox" readonly' : ''}></div></label>
    <label>Пароль<div class="with-icon">${icon('lock')}<input name="password" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'Не менее 12 символов' : 'Ваш пароль'}" type="password" minlength="12" maxlength="256" required>${ib('eye', 'Показать или скрыть пароль', 'eye')}</div></label>
    ${signup ? input('code', setup ? 'Код настройки' : 'Код приглашения', '', `type="password" autocomplete="off" placeholder="${setup ? 'SETUP_TOKEN' : 'gz-…'}"`) : ''}
    <div class="error" role="alert"></div><button class="primary submit">${setup ? 'Активировать' : signup ? 'Создать аккаунт' : 'Войти'}${icon('arrow')}</button></form>
    ${session.setup && !setup ? button('setup', 'Первая настройка tirvox', 'keys', 'link setup') : ''}
  </div><div class="auth-foot">${icon('lock')}Регистрация по приглашению</div></main>`;
  $('#auth').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.submit');
    btn.disabled = true;
    try {
      await api(signup ? 'register' : 'login', Object.fromEntries(new FormData(e.target)));
      await boot();
    } catch (e) {
      failure(e);
    } finally {
      btn.disabled = false;
    }
  };
}
const pages = {
  overview: 'Обзор',
  models: 'Модели',
  keys: 'Ключи API',
  requests: 'Запросы',
  stats: 'Статистика',
  providers: 'Провайдеры',
  balance: 'Балансы',
  members: 'Пользователи',
  routes: 'Маршруты',
  user: 'Профиль',
};
const main = ['overview', 'models', 'keys', 'requests', 'stats'],
  admin = ['providers', 'balance', 'members', 'routes'];
const nav = (names) =>
  names
    .map((n) => `<a href="#${n}" class="${n === page ? 'active' : ''}">${icon(n)}${pages[n]}</a>`)
    .join('');
const endpoint = () => `<div class="endpoint"><code>${esc(apiURL)}</code>${copy(apiURL)}</div>`;
const quota = () =>
  state.user.quota
    ? `${num(state.stats.find((d) => d.day === state.today)?.calls)} / ${num(state.user.quota)}`
    : 'Без лимита';
let unmountMap, focusProvider;
function layout() {
  unmountMap?.();
  unmountMap = null;
  const u = state.user,
    owner = u.role === 'admin';
  root.innerHTML = `<aside>${brand}<nav><h3>Кабинет</h3>${nav(main)}${owner ? '<h3>Администрирование</h3>' + nav(admin) : ''}</nav>
    <footer>${button('theme', document.body.classList.contains('light') ? 'Тёмная тема' : 'Светлая тема', 'theme', 'link')}${nav(['user'])}${button('logout', 'Выйти', 'logout', 'link')}</footer></aside>
    <div id="shade" data-a="menu"></div><main class="dash"><header><div class="row">${ib('menu', 'Меню', 'menu')}<h1>${pages[page]}</h1></div><div class="row">${ib('refresh', 'Обновить', 'refresh')}
    <div class="quota">Сегодня <b>${quota()}</b></div><a href="#user" class="profile"><span class="avatar">${esc(u.login[0].toUpperCase())}</span><span>${cell(u.login, owner ? 'Администратор' : 'Пользователь')}</span></a></div></header>
    <article>${content()}</article></main>`;
  document.title = `${pages[page]} · Gazyava API`;
  const map = $('.route-map');
  if (map)
    unmountMap = mountRouteMap(map, {
      api,
      esc,
      icon,
      showRoute,
      openProvider(id) {
        focusProvider = id;
        location.hash = 'providers';
      },
    });
  if (page === 'providers' && focusProvider) {
    $(`[data-a="provider"][data-id="${CSS.escape(focusProvider)}"]`)
      ?.closest('section')
      .scrollIntoView({ block: 'start' });
  }
  focusProvider = null;
}
async function render() {
  if (!session?.user) return;
  const seq = ++sequence;
  const target = location.hash.slice(1);
  const name =
    main.includes(target) || target === 'user' || (session.user.role === 'admin' && admin.includes(target))
      ? target
      : 'overview';
  const extra = {
    requests: 'history',
    routes: 'history?all=1',
    members: 'members',
    balance: 'providers',
    providers: 'providers',
  }[name];
  const [data, more] = await Promise.all([api('state'), extra ? api(extra) : null]);
  if (seq !== sequence) return;
  page = name;
  state = data;
  detail = more;
  layout();
  if (page === 'balance') refreshBalances(seq).catch(failure);
}
async function boot() {
  sequence++;
  session = await api('session');
  if (!session.user) {
    unmountMap?.();
    unmountMap = null;
    state = detail = null;
    login();
    return;
  }
  await render();
}
function stats(days) {
  const data = Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.parse(state.today) - (days - i - 1) * 86400000).toISOString().slice(0, 10);
    return state.stats.find((d) => d.day === day) || { day, calls: 0, ok: 0, input: 0, output: 0 };
  });
  const sum = (key) => data.reduce((n, d) => n + d[key], 0),
    peak = Math.max(...data.map((d) => d.calls), 1);
  const bars = data
    .map(
      (d) =>
        `<div title="${d.day}: ${num(d.calls)}"><meter min="0" max="${peak}" value="${d.calls}"></meter><small>${d.day.slice(5).split('-').reverse().join('.')}</small></div>`
    )
    .join('');
  return panel(
    'Активность',
    'stats',
    `<div class="metrics"><div>Запросы<strong>${num(sum('calls'))}</strong><small>Успешно: ${num(sum('ok'))}</small></div>
    <div>Токены<strong>${num(sum('input') + sum('output'))}</strong><small>Ввод: ${num(sum('input'))} · Вывод: ${num(sum('output'))}</small></div></div>
    <div class="chart ${days > 7 ? 'dense' : ''}">${bars}</div><small>Дни по UTC. Токены учитываются, если провайдер передал usage.</small>`,
    `<div class="row periods">${[7, 30, 90].map((n) => button('period', `${n} дн.`, '', days === n ? 'selected' : '', n)).join('')}</div>`
  );
}
function content() {
  const { user, models, keys } = state;
  if (page === 'overview') {
    const d = state.stats.find((r) => r.day === state.today);
    return `<div class="hero"><h3>${icon('pulse')}Сегодня · UTC</h3><h2>${esc(user.login)}</h2><div class="row counters">${[
      ['Запросы', d?.calls],
      ['Токены', (d?.input || 0) + (d?.output || 0)],
      ['Модели', models.length],
    ]
      .map(([label, n]) => `<div>${label}<strong>${num(n)}</strong></div>`)
      .join('')}</div>
      <a href="#keys" class="glass">${icon('keys')}Ключи API · ${keys.length}${icon('arrow')}</a></div>
      ${user.role === 'admin' ? '<section class="route-map" aria-label="Карта маршрутов"></section>' : ''}
      ${panel('Подключение к API', 'link', `<p>Base URL для OpenAI-совместимого клиента</p>${endpoint()}`, button('key', 'Создать ключ', 'plus', 'primary'))}
      ${stats(period)}`;
  }
  if (page === 'stats') return stats(period);
  if (page === 'models')
    return panel(
      'Доступные модели · ' + models.length,
      'models',
      `<input type="search" id="search" aria-label="Поиск модели" placeholder="Найти по ID" value="${esc(search)}"><div class="model-list">${modelRows()}</div>`
    );
  if (page === 'keys')
    return panel(
      'Личные ключи',
      'keys',
      `${endpoint()}<p>Полный ключ показывается один раз при создании. Отозванный ключ сразу перестаёт работать.</p>` +
        (keys.length
          ? table(
              ['Название', 'Ключ', 'Создан', ''],
              keys.map((k) => [
                esc(k.label),
                '••••' + esc(k.hint),
                date(k.created),
                button('revoke', 'Отозвать', 'trash', 'danger', k.id),
              ])
            )
          : empty('keys', 'Ключей пока нет', 'Создайте личный ключ для подключения приложений.')),
      button('key', 'Создать ключ', 'plus', 'primary')
    );
  if (page === 'user')
    return panel(
      'Ваш аккаунт',
      'user',
      `<div class="line">Логин <b>${esc(user.login)}</b></div><div class="line">Права ${tag(user.role === 'admin' ? 'Администратор' : 'Пользователь')}</div><div class="line">Запросы сегодня <b>${quota()}</b></div><p>Лимит запросов обновляется в 00:00 UTC.</p>`,
      button('password', 'Сменить пароль', 'lock')
    );
  if (page === 'requests' || page === 'routes')
    return panel(
      page === 'routes' ? 'Все пользователи' : 'Последние запросы',
      'requests',
      detail.length
        ? table(
            ['Модель', 'Время', 'Статус', 'Токены', 'Длительность', ''],
            detail.map((r) => [
              cell(r.model, (r.login ? r.login + ' · ' : '') + r.endpoint),
              date(r.started / 1000),
              tag(r.status, r.status === 200),
              r.input == null && r.output == null ? '—' : num(r.input + r.output),
              num(r.duration) + ' мс',
              r.attempts ? button('route', 'Маршрут', 'routes', '', r.id) : '',
            ])
          )
        : empty('requests', 'Запросов пока нет', 'Здесь появятся последние 50 обращений к моделям.')
    );
  if (page === 'members')
    return (
      panel(
        'Пользователи · ' + detail.users.length,
        'members',
        table(
          ['Аккаунт', 'Статус', 'Сегодня', 'Лимит в день', ''],
          detail.users.map((u) => [
            cell(u.login, u.role === 'admin' ? 'Администратор' : date(u.created)),
            tag(u.enabled ? 'Активен' : 'Отключён', u.enabled),
            num(u.calls),
            u.quota ? num(u.quota) : '∞',
            u.role === 'admin' ? '' : ib('member', 'Изменить лимит и доступ', 'edit', u.id),
          ])
        ),
        button('invite', 'Пригласить', 'plus', 'primary')
      ) +
      panel(
        'Активные приглашения',
        'keys',
        detail.invites.length
          ? table(
              ['Создано', 'Действует до', 'Лимит в день', ''],
              detail.invites.map((v) => [
                date(v.created),
                date(v.expires),
                num(v.quota),
                button('cancel', 'Отозвать', '', 'danger', v.id),
              ])
            )
          : '<p>Нет неиспользованных приглашений.</p>'
      )
    );
  if (page === 'providers')
    return (
      panel(
        'Провайдеры · ' + detail.length,
        'providers',
        '<p>Сначала используется меньший номер приоритета. Ключи одного провайдера чередуются.</p>',
        button('provider', 'Добавить', 'plus', 'primary')
      ) +
      (detail.length
        ? detail.map(providerCard).join('')
        : empty(
            'providers',
            'Добавьте первого провайдера',
            'Укажите адрес API, затем добавьте ключи и модели.'
          ))
    );
  return balances();
}
function modelRows() {
  const items = state.models.filter((m) => m.toLowerCase().includes(search.toLowerCase()));
  return items.length
    ? items.map((m) => `<div class="line"><code>${esc(m)}</code>${copy(m)}</div>`).join('')
    : empty(
        'models',
        search ? 'Совпадений нет' : 'Моделей пока нет',
        'Здесь отображаются ID доступных моделей.'
      );
}
function providerCard(p) {
  const keys = p.keys.map((k) => {
    const waiting = k.available * 1000 > Date.now();
    return [
      cell(k.label, '••••' + k.hint),
      tag(
        !k.enabled ? 'Отключён' : waiting ? 'Пауза до ' + date(k.available) : 'Активен',
        k.enabled && !waiting
      ) + `<small>${esc(k.issue)}</small>`,
      num(k.ok) + ' / ' + num(k.failed),
      `<div class="row">${ib('probe', 'Проверить через /models', 'pulse', k.id)}${ib('updateKey', 'Изменить и сбросить паузу', 'edit', k.id)}${ib('dropKey', 'Удалить', 'trash', k.id)}</div>`,
    ];
  });
  return panel(
    `${p.priority}. ${p.name}`,
    'providers',
    `<p>${esc(p.base)}</p><div class="row tools">${tag(p.enabled ? 'Включён' : 'Выключен', p.enabled)}<span>Модели: ${p.models.length} · Псевдонимы: ${p.aliases.length}</span>${button('sync', 'Загрузить модели', 'refresh', '', p.id)}${button('addKeys', 'Добавить ключи', 'plus', '', p.id)}</div>
    ${p.sync_error ? `<p class="error">${esc(p.sync_error)}</p>` : ''}${p.synced ? `<small>Синхронизация: ${date(p.synced)}</small>` : ''}
    ${keys.length ? table(['Ключ', 'Статус', 'Успехи / ошибки', ''], keys) : '<p>Для маршрутизации нужен хотя бы один ключ.</p>'}`,
    `<div class="row">${button('provider', 'Изменить', 'edit', '', p.id)}${ib('remove', 'Удалить провайдера', 'trash', p.id)}</div>`
  );
}
function billing(p) {
  const url = new URL(p.base);
  return (
    url.pathname === '/v1' &&
    /^(api\.(kkapi\.us|keyruo\.com|xingchiapi\.com)|krypton-api\..+)$/.test(url.hostname)
  );
}
const issues = new Map();
function balances() {
  return (
    panel(
      'Остатки по ключам',
      'balance',
      '<p>Ключи могут использовать один кошелёк. Остатки показаны отдельно. Обновление каждые 5 минут, пока открыт раздел.</p>'
    ) +
    (detail.length
      ? detail
          .map((p) =>
            panel(
              p.name,
              'balance',
              billing(p) && p.keys.length
                ? table(
                    ['Ключ', 'Остаток', 'Обновлено', ''],
                    p.keys.map((k) => [
                      cell(k.label, '••••' + k.hint),
                      (k.balance
                        ?.map((item) => `<div>${esc(item.label)}: <b>${esc(item.value)}</b></div>`)
                        .join('') || '—') + `<small>${esc(issues.get(k.id))}</small>`,
                      date(k.checked),
                      ib('balance', 'Обновить баланс', 'refresh', k.id),
                    ])
                  )
                : `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(new URL(p.base).origin)}">Кабинет провайдера ↗</a>`
            )
          )
          .join('')
      : empty('balance', 'Провайдеров пока нет', 'Добавьте провайдеров для проверки балансов.'))
  );
}
async function refreshBalances(seq) {
  const pending = detail
    .filter((p) => billing(p) && p.enabled)
    .flatMap((p) =>
      p.keys.filter((k) => k.enabled && Date.now() - k.checked * 1000 >= 300000).map((k) => [p, k])
    );
  if (!pending.length) return;
  async function work() {
    while (seq === sequence && pending.length) {
      const [p, k] = pending.shift();
      try {
        await api('balance', { id: p.id, keyID: k.id });
        issues.delete(k.id);
      } catch (e) {
        issues.set(k.id, e.message);
      }
    }
  }
  await Promise.all([work(), work(), work()]);
  if (seq !== sequence) return;
  const next = await api('providers');
  if (seq === sequence) {
    detail = next;
    $('article').innerHTML = balances();
  }
}
function dialog(title, body, save, submit = 'Сохранить') {
  modal.innerHTML = `<div class="row heading"><h2>${esc(title)}</h2>${ib('close', 'Закрыть', 'close')}</div><form>${body}<div class="error" role="alert"></div>
    ${save ? `<div class="row end">${button('close', 'Отмена')}<button class="primary submit">${esc(submit)}</button></div>` : ''}</form>`;
  if (!modal.open) modal.showModal();
  $('form', modal).onsubmit = async (e) => {
    e.preventDefault();
    if (!save) return;
    const btn = $('.submit', modal);
    btn.disabled = true;
    try {
      await save(Object.fromEntries(new FormData(e.target)));
    } catch (e) {
      failure(e);
    } finally {
      btn.disabled = false;
    }
  };
}
function reveal(title, value) {
  dialog(
    title,
    `<p>Скопируйте сейчас. После закрытия значение больше не показывается.</p><div class="endpoint"><code>${esc(value)}</code>${copy(value)}</div>${button('close', 'Готово', 'check', 'primary')}`
  );
}
async function mutate(action, data, msg = 'Сохранено') {
  const result = await api(action, data);
  modal.close();
  if (msg) notify(msg);
  await render();
  return result;
}
const limit = (n) => input('quota', 'Запросов в день', n, 'type="number" min="1" max="100000"');
function aliasRow(a = {}) {
  return `<div class="alias"><div class="row">${input('alias', 'Псевдоним', a.id, 'maxlength="180"')}${input('model', 'Базовая модель', a.model, 'maxlength="180"')}${ib('delAlias', 'Удалить псевдоним', 'trash')}</div><label>Системная инструкция (необязательно)<textarea maxlength="16000" rows="2">${esc(a.prompt)}</textarea></label></div>`;
}
function editProvider(p) {
  dialog(
    p ? 'Настройки провайдера' : 'Новый провайдер',
    `<div class="fields">${input('name', 'Название', p?.name, 'maxlength="80"')}${input('priority', 'Приоритет', p?.priority ?? detail.length + 1, 'type="number" min="1" max="9999"')}</div>
    ${input('base', 'Base URL', p?.base, `type="url" placeholder="https://api.example.com/v1" ${p ? 'readonly' : ''}`)}<small>После сохранения адрес фиксируется для защиты ключей.</small>
    <label>ID моделей, по одному на строку<textarea name="models" rows="4" placeholder="Можно загрузить после добавления ключей">${esc(p?.models.join('\n'))}</textarea></label>
    <div id="aliases">${p?.aliases.map(aliasRow).join('') || ''}</div>${button('alias', 'Добавить псевдоним', 'plus')}
    ${check('enabled', 'Включить провайдера', p?.enabled ?? true)}${check('auto', 'Ежечасно заменять модели списком из /models', p?.auto)}`,
    async (data) => {
      const aliases = [...modal.querySelectorAll('.alias')].map((el) => ({
        id: $('[name=alias]', el).value,
        model: $('[name=model]', el).value,
        prompt: $('textarea', el).value,
      }));
      const result = await mutate('provider', {
        id: p?.id,
        revision: p?.revision,
        name: data.name,
        base: data.base,
        priority: +data.priority,
        enabled: !!data.enabled,
        auto: !!data.auto,
        models: data.models
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        aliases,
      });
      if (!p) addKeys(detail.find((v) => v.id === result.id));
    }
  );
}
function addKeys(p) {
  dialog(
    'Ключи · ' + p.name,
    `<p>${esc(p.base)}</p><label>API-ключи, по одному на строку<textarea name="keys" rows="4" autocomplete="off" spellcheck="false" required></textarea></label>
    <label>Имя или префикс группы<input name="label" maxlength="48" placeholder="Аккаунт"></label><small>До 30 ключей. Дубликаты пропускаются.</small>`,
    async (data) => {
      const list = data.keys
        .split('\n')
        .map((v) => v.trim())
        .filter(Boolean);
      const keys = list.map((value, i) => ({
        value,
        label:
          (data.label.trim() || 'Ключ') +
          (list.length > 1 || !data.label.trim() ? ' ' + (p.keys.length + i + 1) : ''),
      }));
      const saved = await mutate('addKeys', { id: p.id, keys }, '');
      notify('Добавлено: ' + saved.added);
    },
    'Добавить'
  );
}
function timing(r, attempts) {
  const first = attempts[0],
    last = attempts.at(-1);
  if (first?.offsetMs == null) return '';
  const items = [['Подготовка', first.offsetMs]];
  if (attempts.length > 1) items.push(['Предыдущие попытки', last.offsetMs - first.offsetMs]);
  if (last.firstByteMs != null) items.push(['До первого байта', last.firstByteMs]);
  if (last.firstTextMs != null)
    items.push(['До первого текста', last.firstTextMs], ['От текста до конца', last.streamMs]);
  const rows = items.map(([name, ms]) => [name, `${num(ms)} мс`]);
  if (r.status === 200 && r.output > 0 && r.duration > 0) {
    const rate = (ms) =>
      `${((1000 * r.output) / ms).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ток/с`;
    rows.push(['За весь запрос', rate(r.duration)]);
    if (last.streamMs >= 250) rows.push(['После первого текста', '≈ ' + rate(last.streamMs)]);
  }
  return `<dl class="route-timing">${rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('')}</dl><p>Замеры на Worker. Время попытки включает открытие ключа и ожидание заголовков. Скорость рассчитана по выходным токенам провайдера, включая возможные токены рассуждений.</p>`;
}
function showRoute(r) {
  const attempts = JSON.parse(r.attempts);
  dialog(
    'Маршрут запроса',
    `<p>${esc(r.login)} → ${esc(r.model)} · ${esc(r.endpoint)}</p>
     <p>${date(r.started / 1000)} · HTTP ${esc(r.status)} · ${num(r.duration)} мс</p>` +
      timing(r, attempts) +
      attempts
        .map(
          (t) =>
            `<div class="attempt">${cell(t.provider, t.key + ' ••••' + t.hint)}${icon('arrow')}<code>${esc(t.model)}</code>${tag(t.issue || 'HTTP ' + t.status, !t.issue)}<small>${num(t.ms)} мс</small></div>`
        )
        .join('')
  );
}
async function handle(btn) {
  const { a, id } = btn.dataset;
  if (a === 'copy') {
    try {
      await navigator.clipboard.writeText(id);
      if (modal.open) {
        btn.innerHTML = icon('check');
      } else notify('Скопировано');
    } catch {
      notify('Выделите значение и скопируйте его вручную');
    }
    return;
  }
  if (a === 'close') return modal.close();
  if (a === 'menu') return document.body.classList.toggle('opened');
  if (['setup', 'login', 'register'].includes(a)) return login(a);
  if (a === 'eye') {
    const field = $('[name=password]');
    field.type = field.type === 'password' ? 'text' : 'password';
    return;
  }
  if (a === 'logout') {
    await api('logout', {});
    history.replaceState(null, '', location.pathname);
    document.body.classList.remove('opened');
    await boot();
    return;
  }
  if (a === 'theme') {
    localStorage.theme = document.body.classList.toggle('light') ? 'light' : 'dark';
    layout();
    return;
  }
  if (a === 'refresh') return render();
  if (a === 'period') {
    period = Number(id);
    layout();
    return;
  }
  if (a === 'key')
    return dialog(
      'Создать личный ключ',
      input('label', 'Название', '', 'maxlength="48" placeholder="Например, OpenCode"'),
      async (d) => {
        const result = await api(a, d);
        reveal('Личный API-ключ', result.key);
        await render();
      },
      'Создать'
    );
  if (a === 'password')
    return dialog(
      'Сменить пароль',
      input('current', 'Текущий пароль', '', 'type="password" autocomplete="current-password"') +
        input(
          'password',
          'Новый пароль',
          '',
          'type="password" minlength="12" maxlength="256" autocomplete="new-password"'
        ) +
        '<small>Не менее 12 символов. Остальные сеансы будут закрыты.</small>',
      (d) => mutate(a, d)
    );
  if (a === 'invite')
    return dialog(
      'Одноразовое приглашение',
      limit(100) + '<small>Код действует 7 дней. Лимит можно изменить после регистрации.</small>',
      async (d) => {
        const result = await api(a, { quota: +d.quota });
        reveal('Код приглашения', result.code);
        await render();
      },
      'Создать код'
    );
  if (a === 'member') {
    const u = detail.users.find((v) => v.id === id);
    return dialog(
      'Доступ · ' + u.login,
      limit(u.quota) + check('enabled', 'Аккаунт активен', u.enabled),
      (d) => mutate(a, { id, quota: +d.quota, enabled: !!d.enabled })
    );
  }
  if (a === 'route') return showRoute(detail.find((v) => v.id === id));
  const p = Array.isArray(detail)
    ? detail.find((v) => v.id === id || v.keys?.some((k) => k.id === id))
    : null;
  const key = p?.keys?.find((v) => v.id === id),
    ref = { id: p?.id, keyID: id };
  if (a === 'provider') return editProvider(p);
  if (a === 'alias') return $('#aliases').insertAdjacentHTML('beforeend', aliasRow());
  if (a === 'delAlias') return btn.closest('.alias').remove();
  if (a === 'addKeys') return addKeys(p);
  if (a === 'updateKey')
    return dialog(
      'Настройки ключа',
      input('label', 'Название', key.label, 'maxlength="60"') +
        check('enabled', 'Включён', key.enabled) +
        '<small>Сохранение также снимает временную паузу.</small>',
      (d) => mutate(a, { ...ref, label: d.label, enabled: !!d.enabled })
    );
  if (a === 'probe') {
    const result = await api(a, ref);
    return notify('Ключ работает · моделей: ' + result.count);
  }
  if (a === 'balance') {
    await api(a, { ...ref, force: true });
    issues.delete(id);
    return render();
  }
  const confirm = {
    sync: 'Заменить модели актуальным списком /models?',
    revoke: 'Отозвать личный ключ?',
    remove: 'Удалить провайдера и все его ключи?',
    dropKey: 'Удалить ключ провайдера?',
    cancel: 'Отозвать приглашение?',
  }[a];
  if (confirm)
    return dialog(
      'Подтверждение',
      `<p>${confirm}</p>`,
      () => mutate(a, a === 'dropKey' ? ref : { id }),
      'Подтвердить'
    );
}
modal.addEventListener('close', () => {
  if (!modal.open) modal.innerHTML = '';
});
document.addEventListener('click', async (e) => {
  if (e.target.closest('a')) document.body.classList.remove('opened');
  const btn = e.target.closest('[data-a]');
  if (!btn) return;
  btn.disabled = true;
  try {
    await handle(btn);
  } catch (e) {
    failure(e);
  } finally {
    btn.disabled = false;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    search = e.target.value;
    $('.model-list').innerHTML = modelRows();
  }
});
window.addEventListener('hashchange', () => {
  modal.close();
  window.scrollTo(0, 0);
  render().catch(failure);
});
setInterval(() => {
  if (session?.user && page === 'balance' && !document.hidden && !modal.open) render().catch(failure);
}, 300000);
document.body.classList.toggle('light', localStorage.theme === 'light');
boot().catch((e) => {
  root.innerHTML = `<main class="loading">${esc(e.message)}<a class="btn" href="/">Повторить</a></main>`;
});
