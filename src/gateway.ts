import { ApiError, check, hash, json, now, readJSON, rows, sql, today, uuid } from './common.ts';
import type { Env, Form, User } from './common.ts';
import { modelID, online, unlock, visibleModels } from './providers.ts';
import type { Alias, Credential, Provider } from './providers.ts';

type Attempt = {
  providerId: string;
  keyId: string;
  provider: string;
  key: string;
  hint: string;
  model: string;
  status: number;
  ms: number;
  offsetMs: number;
  firstByteMs?: number;
  firstTextMs?: number;
  streamMs?: number;
  issue: string;
};
const endpoints = [
  '/v1/chat/completions',
  '/v1/responses',
  '/v1/embeddings',
  '/v1/completions',
  '/v1/messages',
];
async function principal(env: Env, req: Request) {
  const token =
    req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1] || req.headers.get('x-api-key');
  check(token && /^sk-gz-[\w-]{43}$/.test(token), 'Нужен личный API-ключ', 401);
  const user = await sql(
    env,
    `SELECT u.id,u.login,u.role,u.quota FROM users u JOIN api_keys k ON u.id=k.owner
    WHERE k.digest=? AND u.enabled=1`,
    await hash(token)
  ).first<User>();
  check(user, 'Недействительный API-ключ', 401);
  return user;
}
function remap(body: Form, path: string, mapping?: Alias) {
  if (!mapping) return body;
  const result = { ...body, model: mapping.model } as Form;
  const prompt = mapping.prompt;
  if (prompt) {
    if (path === '/v1/chat/completions' && Array.isArray(body.messages))
      result.messages = [{ role: 'system', content: prompt }, ...body.messages];
    else if (path === '/v1/responses' && (body.instructions == null || typeof body.instructions === 'string'))
      result.instructions = prompt + (body.instructions ? '\n\n' + body.instructions : '');
    else if (path === '/v1/messages' && Array.isArray(body.system))
      result.system = [{ type: 'text', text: prompt }, ...body.system];
    else if (path === '/v1/messages' && (body.system == null || typeof body.system === 'string'))
      result.system = prompt + (body.system ? '\n\n' + body.system : '');
    else throw new ApiError(400, 'Модель с системной инструкцией несовместима с форматом запроса');
  }
  return result;
}
async function routes(env: Env, model: string) {
  // Keep paused direct matches: a same-named alias must never take their place.
  const options = await rows<
    Pick<Provider, 'id' | 'name' | 'base'> & { mapping: string | null; pool: string }
  >(
    env,
    `
    WITH candidates AS MATERIALIZED (
      SELECT p.id,p.name,p.base,p.priority,
        EXISTS(SELECT 1 FROM json_each(p.models) WHERE value=?1) AS direct,
        (SELECT a.value FROM json_each(p.aliases) a WHERE json_extract(a.value,'$.id')=?1
          AND json_extract(a.value,'$.model') IN (SELECT value FROM json_each(p.models)) LIMIT 1) AS alias
      FROM providers p WHERE p.enabled=1 AND EXISTS(
        SELECT 1 FROM credentials WHERE provider=p.id AND enabled=1)
    )
    SELECT p.id,p.name,p.base,CASE WHEN direct=0 THEN alias END AS mapping,
      (SELECT json_group_array(json_object('id',id,'label',label,'hint',hint,'secret',secret)) FROM (
        SELECT id,label,hint,secret FROM credentials WHERE provider=p.id AND enabled=1
          AND available<=unixepoch() ORDER BY used,rowid LIMIT 20)) AS pool
    FROM candidates p WHERE direct=1 OR (alias IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM candidates WHERE direct=1)) ORDER BY priority,name`,
    model
  );
  return options.map((p) => ({
    p,
    mapping: p.mapping ? (JSON.parse(p.mapping) as Alias) : undefined,
    keys: JSON.parse(p.pool) as Omit<Credential, 'provider'>[],
  }));
}
// Inspect only short usage records while passing every byte straight through, including SSE.
class Meter {
  firstByte?: number;
  firstText?: number;
  input: number | null = null;
  output: number | null = null;
  decoder = new TextDecoder();
  buffer = '';
  skip = false;
  parse(data: string) {
    if (!data.includes('"usage"') && (this.firstText !== undefined || !/"(?:delta|text)"/.test(data))) return;
    try {
      const obj = JSON.parse(data);
      if (this.firstText === undefined) {
        const choice = obj.choices?.[0];
        const text =
          choice?.delta?.content ??
          choice?.text ??
          obj.delta?.text ??
          (obj.type === 'response.output_text.delta' ? obj.delta : undefined);
        if (typeof text === 'string' && text.length) this.firstText = Date.now();
      }
      const usage = obj.usage || obj.response?.usage || obj.message?.usage;
      if (!usage) return;
      const a = usage.input_tokens ?? usage.prompt_tokens,
        b = usage.output_tokens ?? usage.completion_tokens;
      if (Number.isSafeInteger(a) && a >= 0) this.input = a;
      if (Number.isSafeInteger(b) && b >= 0) this.output = b;
    } catch {
      /* optional metrics must never break streaming */
    }
  }
  feed(chunk: Uint8Array | undefined, sse: boolean) {
    if (chunk?.length) this.firstByte ??= Date.now();
    if (!sse && this.skip) return;
    const text = this.decoder.decode(chunk, { stream: !!chunk });
    if (!sse) {
      if (!this.skip) this.buffer += text;
      if (this.buffer.length > 1048576) {
        this.buffer = '';
        this.skip = true;
      }
      if (!chunk) this.parse(this.buffer);
      return;
    }
    const lines = text.split('\n');
    for (const [i, line] of lines.entries()) {
      if (!this.skip) this.buffer += line;
      if (this.buffer.length > 262144) {
        this.buffer = '';
        this.skip = true;
      }
      if (i === lines.length - 1 && chunk) break;
      if (this.buffer.startsWith('data:')) this.parse(this.buffer.slice(5));
      this.buffer = '';
      this.skip = false;
    }
  }
}

export async function gateway(env: Env, req: Request, ctx: ExecutionContext, path: string) {
  const started = Date.now();
  const user = await principal(env, req);
  if (req.method === 'GET' && path === '/v1/models') {
    const models = visibleModels(await online(env));
    return json({
      object: 'list',
      data: models.map((id) => ({ id, object: 'model', created: 0, owned_by: 'gazyavaapi' })),
    });
  }
  check(req.method === 'POST' && endpoints.includes(path), 'Неизвестный путь API', 404);
  const body = await readJSON(req, 8 * 1024 * 1024),
    model = modelID(body.model);
  const options = await routes(env, model);
  check(options.length, 'Модель недоступна', 404);
  for (const option of options) if (option.mapping) remap(body, path, option.mapping);
  check(
    options.some((o) => o.keys.length),
    'Все ключи временно на паузе',
    503
  );
  const day = today(),
    attempts: Attempt[] = [],
    meter = new Meter();
  // One reservation per incoming request, even during concurrent use of several personal keys.
  const reserve = await sql(
    env,
    `INSERT INTO daily(owner,day,calls) VALUES (?,?,1)
    ON CONFLICT(owner,day) DO UPDATE SET calls=calls+1 WHERE ?=0 OR calls<?`,
    user.id,
    day,
    user.quota,
    user.quota
  ).run();
  check(reserve.meta.changes, 'Дневной лимит исчерпан. Обновление в 00:00 UTC.', 429);
  async function record(status: number) {
    await env.DB.batch([
      sql(
        env,
        `INSERT INTO requests(id,owner,model,endpoint,started,status,duration,attempts,input,output)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,
        uuid(),
        user.id,
        model,
        path,
        started,
        status,
        Date.now() - started,
        JSON.stringify(attempts),
        meter.input,
        meter.output
      ),
      sql(
        env,
        'UPDATE daily SET ok=ok+?,input=input+?,output=output+? WHERE owner=? AND day=?',
        Number(status === 200),
        meter.input ?? 0,
        meter.output ?? 0,
        user.id,
        day
      ),
    ]);
  }
  let status = 502;
  loop: for (const { p, mapping, keys } of options) {
    if (!keys.length) continue;
    const payload = JSON.stringify(remap(body, path, mapping));
    for (const key of keys) {
      if (attempts.length >= 20) break loop;
      const start = Date.now(),
        controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 180000);
      const attempt: Attempt = {
        offsetMs: start - started,
        providerId: p.id,
        keyId: key.id,
        provider: p.name,
        key: key.label,
        hint: key.hint,
        model: mapping?.model || model,
        status: 0,
        ms: 0,
        issue: '',
      };
      attempts.push(attempt);
      let res: Response | undefined;
      let unlocked = false;
      try {
        const token = await unlock(env, p, key);
        unlocked = true;
        res = await fetch(p.base + path.slice(3), {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            accept: body.stream ? 'text/event-stream' : 'application/json',
          },
          body: payload,
          redirect: 'manual',
          signal: controller.signal,
        });
        attempt.status = res.status;
      } catch {
        attempt.issue = controller.signal.aborted
          ? 'Таймаут ответа'
          : unlocked
            ? 'Ошибка соединения'
            : 'Не удалось открыть ключ';
      } finally {
        clearTimeout(timeout);
        attempt.ms = Date.now() - start;
      }
      const type = res?.headers.get('content-type') || 'application/json';
      const sse = type.toLowerCase().startsWith('text/event-stream');
      if (res?.status === 200 && res.body && (sse || /json/i.test(type))) {
        ctx.waitUntil(
          sql(
            env,
            `UPDATE credentials SET ok=ok+1,used=?,issue=NULL,available=0 WHERE id=?`,
            start,
            key.id
          ).run()
        );
        const stream = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, target) {
            meter.feed(chunk, sse);
            target.enqueue(chunk);
          },
          flush() {
            meter.feed(undefined, sse);
          },
        });
        const finish = (code: number) => {
          if (meter.firstByte !== undefined) attempt.firstByteMs = meter.firstByte - started;
          if (sse && meter.firstText !== undefined) {
            attempt.firstTextMs = meter.firstText - started;
            attempt.streamMs = Date.now() - meter.firstText;
          }
          if (code !== 200) attempt.issue = 'Передача прервана';
          return record(code);
        };
        ctx.waitUntil(
          res.body.pipeTo(stream.writable).then(
            () => finish(200),
            () => finish(502)
          )
        );
        return new Response(stream.readable, {
          headers: {
            'content-type': sse ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8',
            'cache-control': 'no-store, no-transform',
            'x-content-type-options': 'nosniff',
          },
        });
      }
      await res?.body?.cancel().catch(() => {});
      const code = attempt.status;
      attempt.issue ||= code === 200 ? 'Неожиданный формат ответа' : `HTTP ${code}`;
      const clientError = [400, 409, 413, 422].includes(code);
      const pause =
        clientError || code === 404 ? 0 : code === 401 || code === 403 ? 600 : code === 429 ? 60 : 15;
      await sql(
        env,
        'UPDATE credentials SET failed=failed+1,used=?,issue=?,available=? WHERE id=?',
        start,
        attempt.issue,
        now() + pause,
        key.id
      ).run();
      status = clientError || code === 429 || code === 404 ? code : controller.signal.aborted ? 504 : 502;
      if (clientError) break loop;
      if (code === 404) continue loop;
    }
  }
  await record(status);
  throw new ApiError(
    status,
    status === 429
      ? 'Провайдеры исчерпали лимит'
      : status < 500
        ? 'Проверьте модель и параметры запроса'
        : 'Провайдеры временно недоступны'
  );
}
