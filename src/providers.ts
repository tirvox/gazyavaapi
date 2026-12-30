import {
  ApiError,
  check,
  changed,
  flag,
  hash,
  integer,
  json,
  now,
  readJSON,
  rows,
  seal,
  sql,
  text,
  unseal,
  uuid,
} from './common.ts';
import type { Env, Form } from './common.ts';

export interface Provider {
  id: string;
  name: string;
  base: string;
  priority: number;
  enabled: number;
  models: string;
  aliases: string;
  auto: number;
  revision: number;
}
export interface Credential {
  id: string;
  label: string;
  hint: string;
  secret: string;
  provider: string;
}
export interface Alias {
  id: string;
  model: string;
  prompt: string;
}
export function modelID(value: unknown) {
  const id = text(value, 180);
  check(!/sk-|\s|[<>]/i.test(id), 'Некорректный ID модели');
  return id;
}
function catalog(value: unknown) {
  check(Array.isArray(value) && value.length <= 3000, 'Лимит: 3000 моделей');
  return [...new Set(value.map(modelID))];
}
function endpoint(value: unknown) {
  const base = text(value, 512).replace(/\/+$/, '');
  const error = 'Нужен публичный HTTPS-адрес API без параметров, например https://api.example.com/v1';
  check(URL.canParse(base), error);
  const url = new URL(base);
  check(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.port &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) &&
      !/\.(local|localhost|internal)$/i.test(url.hostname) &&
      /^[\w./~-]*$/.test(url.pathname) &&
      !/sk-/i.test(base),
    error
  );
  return url.origin + url.pathname.replace(/\/+$/, '');
}
export function modelList(p: Provider): string[] {
  return JSON.parse(p.models);
}
export function aliases(p: Provider): Alias[] {
  return JSON.parse(p.aliases);
}
export const online = (env: Env) =>
  rows<Provider>(
    env,
    `SELECT id,name,base,models,aliases FROM providers p
  WHERE enabled=1 AND EXISTS (SELECT 1 FROM credentials WHERE provider=p.id AND enabled=1) ORDER BY priority,name`
  );
export function visibleModels(providers: Provider[]) {
  return [
    ...new Set(
      providers.flatMap((p) => {
        const models = modelList(p);
        return models.concat(
          aliases(p)
            .filter((a) => models.includes(a.model))
            .map((a) => a.id)
        );
      })
    ),
  ].sort();
}
// Only display fields are needed on the overview. In particular, keep alias prompts out of the map.
export async function routeConfig(env: Env) {
  const [people, providers, keys] = await env.DB.batch<Record<string, unknown>>([
    sql(env, 'SELECT id,login,enabled FROM users ORDER BY role,login'),
    sql(env, 'SELECT id,name,priority,enabled,models,aliases FROM providers ORDER BY priority,name'),
    sql(env, 'SELECT id,provider,label,hint,enabled,available,issue FROM credentials ORDER BY rowid'),
  ]);
  return {
    users: people.results,
    providers: providers.results.map((row) => {
      const p = row as unknown as Provider;
      return {
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        priority: p.priority,
        models: modelList(p),
        aliases: aliases(p).map(({ id, model }) => ({ id, model })),
        keys: keys.results.filter((key) => key.provider === p.id),
      };
    }),
  };
}
export async function dashboard(env: Env) {
  const providers = await rows<Provider>(env, 'SELECT * FROM providers ORDER BY priority,name');
  const keys = await rows(
    env,
    `SELECT id,provider,label,hint,enabled,available,ok,failed,issue,balance,checked
    FROM credentials ORDER BY rowid`
  );
  return providers.map((p) => ({
    ...p,
    models: modelList(p),
    aliases: aliases(p),
    keys: keys
      .filter((k) => k.provider === p.id)
      .map((k) => ({ ...k, balance: k.balance ? JSON.parse(String(k.balance)) : null })),
  }));
}
async function save(env: Env, data: Form) {
  const name = text(data.name),
    base = endpoint(data.base),
    models = catalog(data.models);
  check(!/sk-/i.test(name), 'Не вставляйте ключ в название');
  check(Array.isArray(data.aliases) && data.aliases.length <= 100);
  const mappings = data.aliases.map((alias) => {
    check(alias && typeof alias.prompt === 'string' && alias.prompt.length <= 16000);
    return { id: modelID(alias.id), model: modelID(alias.model), prompt: alias.prompt };
  });
  check(
    new Set([...models, ...mappings.map((a) => a.id)]).size === models.length + mappings.length,
    'ID модели или псевдоним повторяется'
  );
  check(
    mappings.every((a) => models.includes(a.model)),
    'Укажите существующую базовую модель для каждого псевдонима'
  );
  const id = data.id ? text(data.id) : uuid();
  const values = [
    name,
    flag(data.enabled),
    integer(data.priority, 1, 9999),
    JSON.stringify(models),
    JSON.stringify(mappings),
    flag(data.auto),
  ];
  const stmt = data.id
    ? sql(
        env,
        `UPDATE OR IGNORE providers SET name=?,enabled=?,priority=?,models=?,aliases=?,auto=?,revision=revision+1
    WHERE id=? AND base=? AND revision=?`,
        ...values,
        id,
        base,
        integer(data.revision, 1, 1e9)
      )
    : sql(
        env,
        `INSERT OR IGNORE INTO providers(name,enabled,priority,models,aliases,auto,id,base) VALUES(?,?,?,?,?,?,?,?)`,
        ...values,
        id,
        base
      );
  check(
    (await stmt.run()).meta.changes,
    'Имя занято или версия изменилась. Адрес сохранённого провайдера менять нельзя.',
    409
  );
  return json({ id });
}
export async function unlock(
  env: Env,
  p: Pick<Provider, 'id' | 'base'>,
  k: Pick<Credential, 'id' | 'secret'>
) {
  return unseal(env, k.secret, `${p.id}:${k.id}:${p.base}`);
}
async function addKeys(env: Env, p: Provider, data: Form) {
  check(
    Array.isArray(data.keys) && data.keys.length && data.keys.length <= 30,
    'За раз можно добавить от 1 до 30 ключей'
  );
  const statements = await Promise.all(
    data.keys.map(async (row, i) => {
      const key = text(row?.value, 4096),
        label = text(row?.label || `Ключ ${i + 1}`, 60),
        id = uuid();
      check(
        /^[!-~]{8,4096}$/.test(key) && !/sk-/i.test(label) && !label.includes(key),
        'Проверьте имя и значение ключа'
      );
      return sql(
        env,
        `INSERT OR IGNORE INTO credentials(id,provider,label,hint,secret,fingerprint) VALUES(?,?,?,?,?,?)`,
        id,
        p.id,
        label,
        key.length >= 12 ? key.slice(-4) : '',
        await seal(env, key, `${p.id}:${id}:${p.base}`),
        await hash(key)
      );
    })
  );
  const saved = await env.DB.batch(statements);
  return json({ added: saved.filter((r) => r.meta.changes).length });
}
async function remote(url: string, key: string) {
  try {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ApiError(502, `HTTP ${res.status}`);
    }
    return await readJSON(res, 4 * 1024 * 1024);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(502, 'Ошибка соединения с API провайдера');
  }
}
async function discover(env: Env, p: Provider, k: Credential) {
  const secret = await unlock(env, p, k);
  const result = await remote(p.base + '/models', secret);
  const list = result.data ?? result.models;
  check(
    Array.isArray(list) && list.length && !result.error && result.success !== false,
    'Провайдер не вернул список моделей',
    502
  );
  const models = catalog(list.map((m) => (typeof m === 'string' ? m : m?.model_name || m?.id)));
  check(
    models.every((id) => !id.includes(secret)),
    'Некорректное имя модели',
    502
  );
  return models;
}
async function sync(env: Env, p: Provider) {
  const keys = await rows<Credential>(
    env,
    `SELECT * FROM credentials WHERE provider=? AND enabled=1 ORDER BY available,used LIMIT 3`,
    p.id
  );
  let error = 'Сначала добавьте ключ';
  for (const key of keys) {
    let models;
    try {
      models = await discover(env, p, key);
    } catch (e) {
      error = e instanceof ApiError ? e.message : 'Проверьте VAULT_KEY';
      continue;
    }
    await changed(
      sql(
        env,
        `UPDATE providers SET models=?,synced=?,sync_error=NULL,revision=revision+1
      WHERE id=? AND revision=?`,
        JSON.stringify(models),
        now(),
        p.id,
        p.revision
      )
    );
    return json({ count: models.length });
  }
  await sql(
    env,
    'UPDATE providers SET sync_error=?,synced=? WHERE id=? AND revision=?',
    error,
    now(),
    p.id,
    p.revision
  ).run();
  throw new ApiError(502, error + '. Список моделей сохранён без изменений.');
}
export async function scheduled(env: Env) {
  await env.DB.batch([
    sql(env, 'DELETE FROM sessions WHERE expires<=unixepoch()'),
    sql(env, 'DELETE FROM auth_attempts WHERE expires<=unixepoch()'),
    sql(env, 'DELETE FROM invites WHERE expires<=unixepoch() AND used_by IS NULL'),
    sql(env, 'DELETE FROM requests WHERE started < ?', Date.now() - 30 * 86400000),
  ]);
  const providers = await rows<Provider>(
    env,
    'SELECT * FROM providers WHERE auto=1 AND enabled=1 ORDER BY synced LIMIT 10'
  );
  for (const p of providers) {
    try {
      await sync(env, p);
    } catch {
      /* errors are stored per provider */
    }
  }
}

// Only individual numeric fields are sent to the dashboard. Never persist the billing response.
export function parseBalance(kind: string, body: Record<string, any>) {
  const values: { label: string; value: string }[] = [];
  const add = (label: string, n: unknown, units = ' USD', unlimited = false) => {
    if (unlimited === true) values.push({ label, value: 'Без лимита' });
    else if (
      (typeof n === 'string' || typeof n === 'number') &&
      /^-?\d+(\.\d+)?$/.test(String(n)) &&
      String(n).length < 48
    )
      values.push({ label, value: String(n) + units });
  };
  check(!body.error && body.success !== false && body.isValid !== false, 'Нет доступа к балансу', 502);
  if (kind === 'wallets') {
    for (const label of ['standard', 'amethyst']) {
      const wallet = body.wallets?.[label];
      add(label, wallet?.balance_usd, ' USD', wallet?.unlimited);
    }
  } else if (kind === 'token') {
    const d = body.data;
    add('Кошелёк', d?.user_quota?.total_available, ' ед.');
    add('Квота', d?.total_available ?? d?.remain_quota, ' ед.', d?.unlimited_quota);
  } else if ((body.quota?.unit ?? body.unit) === 'USD') {
    if (body.quota) add('Квота', body.quota.remaining);
    else if (body.subscription) add('Подписка', body.remaining, ' USD', body.subscription.unlimited);
    else if (body.mode === 'unrestricted') add('Кошелёк', body.balance);
  }
  check(values.length, 'Нет данных об остатке', 502);
  return values;
}
async function balance(env: Env, p: Provider, k: Credential & { checked: number }, force: boolean) {
  const url = new URL(p.base);
  const kind =
    url.hostname === 'api.kkapi.us'
      ? 'token'
      : url.hostname.startsWith('krypton-api.')
        ? 'wallets'
        : ['api.xingchiapi.com', 'api.keyruo.com'].includes(url.hostname)
          ? 'usage'
          : '';
  check(kind && url.pathname === '/v1', 'Баланс доступен в кабинете провайдера');
  if (now() - k.checked < (force ? 10 : 300)) return json({ cached: true });
  const path = kind === 'token' ? '/api/usage/token/' : kind === 'wallets' ? '/api/me' : '/v1/usage';
  const items = parseBalance(kind, await remote(url.origin + path, await unlock(env, p, k)));
  await changed(
    sql(env, 'UPDATE credentials SET balance=?,checked=? WHERE id=?', JSON.stringify(items), now(), k.id)
  );
  return json({ items });
}
export async function admin(env: Env, action: string, data: Form) {
  if (action === 'provider') return save(env, data);
  const p = await sql(env, 'SELECT * FROM providers WHERE id=?', text(data.id)).first<Provider>();
  check(p, 'Провайдер не найден', 404);
  if (action === 'remove') await changed(sql(env, 'DELETE FROM providers WHERE id=?', p.id));
  else if (action === 'addKeys') return addKeys(env, p, data);
  else if (action === 'sync') return sync(env, p);
  else {
    const key = await sql(
      env,
      'SELECT * FROM credentials WHERE provider=? AND id=?',
      p.id,
      text(data.keyID)
    ).first<Credential & { checked: number }>();
    check(key, 'Ключ не найден', 404);
    if (action === 'dropKey') await changed(sql(env, 'DELETE FROM credentials WHERE id=?', key.id));
    else if (action === 'updateKey') {
      const label = text(data.label, 60);
      check(!/sk-/i.test(label));
      await changed(
        sql(
          env,
          'UPDATE credentials SET enabled=?,label=?,available=0,issue=NULL WHERE id=?',
          flag(data.enabled),
          label,
          key.id
        )
      );
    } else if (action === 'probe') return json({ count: (await discover(env, p, key)).length });
    else if (action === 'balance') return balance(env, p, key, data.force === true);
    else throw new ApiError(404, 'Действие не найдено');
  }
  return json({ ok: true });
}
