import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';

const random = () => randomBytes(32).toString('base64url');
const setup = random(),
  password = random(),
  upstream = [random(), random(), random(), random(), random()];
const origin = 'https://gateway.example.org';
const calls = [];
let mf, db;
const sent = [];
const frames = [
  ': ping\n\n',
  'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
  ...Array.from({ length: 10 }, (_, i) => `data: {"choices":[{"delta":{"content":"я${i}"}}]}\n\n`),
  'data: {"usage":{"completion_tokens":10}}\n\ndata: [DONE]\n\n',
];
async function mockProvider(request) {
  const url = new URL(request.url);
  const index = upstream.indexOf(request.headers.get('authorization')?.slice(7));
  if (index < 0) return new Response('', { status: 401 });
  if (url.pathname === '/v1/models') return Response.json({ data: [{ id: 'test-model' }, { id: 'other' }] });
  if (url.pathname === '/v1/usage')
    return Response.json({ unit: 'USD', quota: { remaining: 0 }, private: upstream[index] });
  const body = await request.json();
  calls.push({ index, body, url: url.pathname, host: url.hostname, cookie: request.headers.get('cookie') });
  if (index < 3) return new Response(upstream[index], { status: [401, 429, 503][index] });
  if (body.stream && body.user === 'paced')
    return new Response(
      new ReadableStream({
        async start(controller) {
          for (const frame of frames) {
            await new Promise((r) => setTimeout(r, 40));
            sent.push(Date.now());
            const bytes = new TextEncoder().encode(frame);
            const split = bytes.indexOf(0xd1) + 1;
            if (split) controller.enqueue(bytes.slice(0, split));
            controller.enqueue(bytes.slice(split));
          }
          controller.close();
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    );
  if (body.stream)
    return new Response(
      'data: {"delta":"тест"}\n\ndata: {"response":{"usage":{"input_tokens":3,"output_tokens":7}}}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }
    );
  return Response.json({ id: 'result', usage: { prompt_tokens: 5, completion_tokens: 8 } });
}
before(async () => {
  const bundle = await build({
    entryPoints: ['src/index.ts'],
    write: false,
    bundle: true,
    format: 'esm',
    target: 'es2022',
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: '2025-10-08',
      bindings: { VAULT_KEY: random(), SETUP_TOKEN: setup },
      d1Databases: ['DB'],
      outboundService: mockProvider,
      cf: false,
      logRequests: false,
    })
  );
  db = await mf.getD1Database('DB');
  for (const file of readdirSync('migrations').sort()) {
    const sql = readFileSync('migrations/' + file, 'utf8').replace(/^--.*$/gm, '');
    for (const stmt of sql.split(/;\s*(?=CREATE\s|$)/i)) if (stmt.trim()) await db.prepare(stmt).run();
  }
});
after(async () => {
  await mf?.dispose();
});
async function call(path, data, auth = {}, status = 200) {
  const r = await mf.dispatchFetch(origin + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin, 'content-type': 'application/json', ...auth },
    body: data ? JSON.stringify(data) : undefined,
  });
  const raw = await r.text();
  await r.waitUntil?.();
  assert.equal(r.status, status, path + ' returned ' + r.status);
  for (const key of upstream) assert.ok(!raw.includes(key), 'leaked upstream credential');
  return {
    data: raw.startsWith('data:') ? raw : JSON.parse(raw),
    cookie: r.headers.get('set-cookie')?.split(';')[0],
  };
}
const post = (action, body, auth, status) => call('/api/' + action, body, auth, status);
const get = async (action, auth, status) => (await post(action, null, auth, status)).data;
const bearer = (key) => ({ authorization: 'Bearer ' + key });
const create = async (login, code, status) => ({
  cookie: (await post('register', { login, password, code }, {}, status)).cookie,
});
let admin, user, client, member, personal, first, second;
test('reserved owner, secure cookie, origin and access checks', async () => {
  await create('TIRVOX', random(), 403);
  admin = await create('tirvox', setup);
  assert.match(admin.cookie, /^__Host-gazy=/);
  await create('Tirvox', setup, 409);
  await post('invite', { quota: 3 }, { ...admin, origin: 'https://other.example.org' }, 403);
  await get('state', {}, 401);
  await call('/v1/models', null, admin, 401);
  assert.equal((await get('state', admin)).user.role, 'admin');
});
test('single-use invite under concurrency, member role, account isolation', async () => {
  const {
    data: { code },
  } = await post('invite', { quota: 3 }, admin);
  const requests = await Promise.all(
    ['member1', 'member2'].map((login) =>
      mf.dispatchFetch(origin + '/api/register', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ login, password, code }),
      })
    )
  );
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409]);
  user = {
    cookie: requests
      .find((r) => r.status === 200)
      .headers.get('set-cookie')
      .split(';')[0],
  };
  for (const r of requests) await r.text();
  await create('again', code, 409);
  member = (await get('state', user)).user;
  assert.equal(member.role, 'user');
  assert.equal(member.quota, 3);
  for (const path of ['providers', 'members', 'history?all=1', 'route-config']) await get(path, user, 403);
  for (const action of ['invite', 'member', 'provider', 'addKeys', 'balance', 'sync'])
    await post(action, {}, user, 403);
  personal = (await post('key', { label: 'client' }, user)).data.key;
  client = bearer(personal);
  const state = await get('state', user);
  assert.ok(!JSON.stringify(state).includes(personal));
  assert.equal((await get('state', admin)).keys.length, 0);
  await post('revoke', { id: state.keys[0].id }, admin, 409);
  await get('state', client, 401);
  assert.equal((await db.prepare('SELECT digest FROM api_keys').first()).digest.length, 43);
});
test('encrypted credentials, model discovery, separate balance, immutable base URL', async () => {
  for (const i of [0, 1]) {
    const config = {
      name: 'Provider ' + i,
      base: i ? 'https://provider.example.org/v1' : 'https://api.keyruo.com/v1',
      priority: i + 1,
      models: ['test-model'],
      aliases: [{ id: 'alias', model: 'test-model', prompt: 'Prefix' }],
      enabled: true,
      auto: false,
    };
    const id = (await post('provider', config, admin)).data.id;
    if (!i) first = id;
    else second = id;
    const keys = upstream.slice(i ? 3 : 0, i ? 5 : 3).map((value, n) => ({ label: 'key ' + n, value }));
    await post('addKeys', { id, keys }, admin);
    assert.equal((await post('addKeys', { id, keys }, admin)).data.added, 0);
    await post('provider', { ...config, id, revision: 1, base: 'https://else.example.org/v1' }, admin, 409);
    assert.equal((await post('sync', { id }, admin)).data.count, 2);
  }
  const [p] = await get('providers', admin);
  assert.ok(!('secret' in p.keys[0]));
  assert.ok(!upstream.includes((await db.prepare('SELECT secret FROM credentials').first()).secret));
  assert.equal(
    (await post('balance', { id: first, keyID: p.keys[0].id }, admin)).data.items[0].value,
    '0 USD'
  );
  assert.deepEqual(
    (await call('/v1/models', null, client)).data.data.map((m) => m.id),
    ['alias', 'other', 'test-model']
  );
});
test('401 → 429 → 503 → SSE, prefix, privacy and usage', async () => {
  await call('/v1/responses', { model: 'missing' }, client, 404);
  const res = await call(
    '/v1/responses',
    { model: 'alias', instructions: 'private-text', stream: true },
    { ...client, ...user }
  );
  assert.match(res.data, /\[DONE\]/);
  assert.deepEqual(
    calls.map((c) => c.index),
    [0, 1, 2, 3]
  );
  assert.ok(
    calls.every(
      (c) => c.body.model === 'test-model' && c.body.instructions === 'Prefix\n\nprivate-text' && !c.cookie
    )
  );
  const logs = await get('history?all=1', admin);
  assert.equal(logs.length, 1);
  assert.deepEqual(
    JSON.parse(logs[0].attempts).map((t) => t.status),
    [401, 429, 503, 200]
  );
  assert.ok(!JSON.stringify(logs).includes('private-text'));
  const [mine] = await get('history', user);
  assert.equal(mine.input, 3);
  assert.equal(mine.output, 7);
  assert.ok(!mine.attempts);
  assert.equal((await get('history', admin)).length, 0);
});
test('admin map links attempts to masked credentials without exposing prompts or secrets', async () => {
  await get('route-config', {}, 401);
  const config = await get('route-config', admin);
  assert.deepEqual(
    config.users.map((u) => u.login),
    ['tirvox', member.login]
  );
  assert.deepEqual(
    config.providers.map((p) => p.id),
    [first, second]
  );
  const [p, q] = config.providers;
  assert.deepEqual(p.aliases, [{ id: 'alias', model: 'test-model' }]);
  assert.ok(!/Prefix|secret|password|fingerprint|digest|https:/.test(JSON.stringify(config)));
  const [r] = await get('history?all=1', admin);
  assert.equal(r.owner, member.id);
  assert.equal(r.model, 'alias');
  const attempts = JSON.parse(r.attempts);
  assert.deepEqual(
    attempts.map((t) => t.providerId),
    [first, first, first, second]
  );
  assert.deepEqual(
    attempts.map((t) => t.keyId),
    [...p.keys, q.keys[0]].map((k) => k.id)
  );
  assert.ok(attempts.every((t) => t.model === 'test-model'));
});
test('cooldown, rotation, chat and atomic last daily slot', async () => {
  await call('/v1/chat/completions', { model: 'alias', messages: [] }, client);
  assert.equal(calls.at(-1).index, 4);
  assert.deepEqual(calls.at(-1).body.messages, [{ role: 'system', content: 'Prefix' }]);
  const requests = await Promise.all(
    [1, 2].map(() =>
      mf.dispatchFetch(origin + '/v1/embeddings', {
        method: 'POST',
        headers: client,
        body: JSON.stringify({ model: 'test-model', input: 'sample' }),
      })
    )
  );
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 429]);
  for (const r of requests) {
    await r.text();
    await r.waitUntil?.();
  }
  const [stats] = (await get('state', user)).stats;
  assert.deepEqual([stats.calls, stats.ok, stats.input, stats.output], [3, 3, 13, 23]);
});
test('paced SSE reaches the client before completion and preserves UTF-8', async () => {
  const auth = bearer((await post('key', { label: 'paced' }, admin)).data.key);
  const start = Date.now();
  const res = await mf.dispatchFetch(origin + '/v1/chat/completions', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ model: 'test-model', stream: true, user: 'paced' }),
  });
  assert.equal(res.status, 200);
  const headers = Date.now() - start,
    reader = res.body.getReader(),
    decoder = new TextDecoder(),
    received = [];
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    while (received.length < frames.length && text.includes(frames.slice(0, received.length + 1).join('')))
      received.push(Date.now());
  }
  const total = Date.now() - start;
  await res.waitUntil?.();
  assert.equal(text, frames.join(''));
  assert.ok(received[2] < sent.at(-1));
  const gaps = (a) => a.slice(3, 12).map((t, i) => t - a[i + 2]);
  console.log({
    headers,
    first: received[0] - start,
    text: received[2] - start,
    total,
    source: gaps(sent),
    client: gaps(received),
    maxLag: Math.max(...received.map((t, i) => t - sent[i])),
  });
  const [row] = await get('history?all=1', admin);
  assert.equal(row.output, 10);
  const attempt = JSON.parse(row.attempts).at(-1);
  assert.ok(attempt.offsetMs <= attempt.firstByteMs);
  assert.ok(attempt.firstByteMs < attempt.firstTextMs);
  assert.ok(attempt.streamMs > 0 && attempt.firstTextMs + attempt.streamMs <= row.duration);
  assert.ok(!row.attempts.includes('я0'));
  await post('revoke', { id: (await get('state', admin)).keys.find((k) => k.label === 'paced').id }, admin);
});
test('paused direct model still takes precedence over another provider alias', async () => {
  const auth = bearer((await post('key', { label: 'precedence' }, admin)).data.key);
  await db.prepare(`UPDATE providers SET models='["alias"]' WHERE id=?`).bind(first).run();
  try {
    await call('/v1/responses', { model: 'alias' }, auth, 503);
  } finally {
    await db.prepare(`UPDATE providers SET models='["test-model","other"]' WHERE id=?`).bind(first).run();
  }
});
test('disable user, invalidate sessions, reopen, revoke API key, change password', async () => {
  await post('member', { id: member.id, quota: 10, enabled: false }, admin);
  await get('state', user, 401);
  await call('/v1/models', null, client, 401);
  await post('member', { id: member.id, quota: 10, enabled: true }, admin);
  await get('state', user, 401);
  const login = { cookie: (await post('login', { login: member.login, password })).cookie };
  const key = (await get('state', login)).keys[0];
  await post('revoke', { id: key.id }, login);
  await call('/v1/models', null, client, 401);
  await post('password', { current: password, password: random() }, login);
  await get('state', login, 401);
  await post('remove', { id: second }, admin);
  assert.equal((await get('providers', admin)).length, 1);
});
test('paused credentials, masked upstream errors and revoked invitations', async () => {
  const key = bearer((await post('key', { label: 'check' }, admin)).data.key);
  await call('/v1/responses', { model: 'test-model' }, key, 503);
  const [p] = await get('providers', admin);
  await post('updateKey', { id: first, keyID: p.keys[0].id, label: 'recheck', enabled: true }, admin);
  const response = await call('/v1/responses', { model: 'test-model' }, key, 502);
  assert.equal(response.data.error.code, 502);
  const invitation = (await post('invite', { quota: 10 }, admin)).data;
  const [item] = (await get('members', admin)).invites;
  await post('cancel', { id: item.id }, admin);
  await create('cancelled', invitation.code, 409);
});
