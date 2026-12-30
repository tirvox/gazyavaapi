import {
  check,
  changed,
  equal,
  flag,
  hash,
  integer,
  json,
  now,
  passwordHash,
  random,
  rows,
  sql,
  text,
  today,
  uuid,
} from './common.ts';
import type { Env, Form, User } from './common.ts';

const WEEK = 7 * 86400;
const profile = 'id,login,role,quota';
function sessionCookie(req: Request, token = '') {
  const secure = new URL(req.url).protocol === 'https:';
  return {
    'set-cookie': `${secure ? '__Host-' : ''}gazy=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? WEEK : 0}${secure ? '; Secure' : ''}`,
  };
}
async function sessionID(req: Request) {
  const name = new URL(req.url).protocol === 'https:' ? '__Host-gazy=' : 'gazy=';
  const cookie = req.headers
    .get('cookie')
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name));
  return hash(cookie?.slice(name.length) || '');
}
export async function session(env: Env, req: Request) {
  const user = await sql(
    env,
    `SELECT ${profile} FROM users JOIN sessions ON owner=id
    WHERE enabled=1 AND digest=? AND expires>unixepoch()`,
    await sessionID(req)
  ).first<User>();
  check(user, 'Войдите в аккаунт', 401);
  return user;
}
async function start(env: Env, req: Request, id: string) {
  const token = random();
  await sql(
    env,
    'INSERT INTO sessions (digest,owner,expires) VALUES (?,?,?)',
    await hash(token),
    id,
    now() + WEEK
  ).run();
  return json({ ok: true }, 200, sessionCookie(req, token));
}
async function throttle(env: Env, req: Request) {
  const bucket = await hash(`${req.headers.get('cf-connecting-ip') || 'local'}:${Math.floor(now() / 600)}`);
  const row = await sql(
    env,
    `INSERT INTO auth_attempts VALUES (?,1,?) ON CONFLICT(bucket)
    DO UPDATE SET hits=hits+1 RETURNING hits`,
    bucket,
    now() + 600
  ).first<{ hits: number }>();
  check(row && row.hits <= 25, 'Слишком много попыток. Повторите через 10 минут.', 429);
}
function password(value: unknown) {
  check(
    typeof value === 'string' && value.length >= 12 && value.length <= 256,
    'Пароль: от 12 до 256 символов'
  );
  return value;
}
export async function authenticate(env: Env, req: Request, action: string, data: Form) {
  if (action === 'logout') {
    await sql(env, 'DELETE FROM sessions WHERE digest=?', await sessionID(req)).run();
    return json({ ok: true }, 200, sessionCookie(req));
  }
  await throttle(env, req);
  const login = text(data.login, 32).toLowerCase();
  check(/^[a-z0-9_][a-z0-9_.-]{2,31}$/.test(login), 'Логин: 3–32 символа, латиница, цифры, точка, дефис и _');
  const pass = password(data.password);
  if (action === 'login') {
    const user = await sql(env, 'SELECT id,password FROM users WHERE login=? AND enabled=1', login).first<{
      id: string;
      password: string;
    }>();
    const actual = await passwordHash(env, pass, user?.password.split('.')[0]);
    check(user && equal(user.password, actual), 'Проверьте логин, пароль и доступ к аккаунту', 401);
    return start(env, req, user.id);
  }
  const id = uuid(),
    code = text(data.code, 256);
  if (login === 'tirvox') {
    check(
      env.SETUP_TOKEN && env.SETUP_TOKEN.length >= 32 && equal(env.SETUP_TOKEN, code),
      'Для tirvox нужен код первоначальной настройки',
      403
    );
    const result = await sql(
      env,
      `INSERT OR IGNORE INTO users(id,login,password,role,quota) VALUES (?,'tirvox',?,'admin',0)`,
      id,
      await passwordHash(env, pass)
    ).run();
    check(result.meta.changes, 'Администратор уже создан. Используйте вход.', 409);
  } else {
    // The conditional INSERT and redeem trigger share a single SQLite transaction.
    const result = await sql(
      env,
      `INSERT OR IGNORE INTO users(id,login,password,quota,invite)
      SELECT ?,?,?,quota,id FROM invites WHERE digest=? AND used_by IS NULL AND expires>unixepoch()`,
      id,
      login,
      await passwordHash(env, pass),
      await hash(code)
    ).run();
    check(result.meta.changes, 'Приглашение недействительно или логин уже занят', 409);
  }
  return start(env, req, id);
}
export async function account(env: Env, req: Request, user: User, action: string, data: Form) {
  if (action === 'password') {
    await throttle(env, req);
    const stored = await sql(env, 'SELECT password FROM users WHERE id=?', user.id).first<string>('password');
    check(
      stored && equal(stored, await passwordHash(env, password(data.current), stored.split('.')[0])),
      'Неверный текущий пароль',
      403
    );
    const result = await env.DB.batch([
      sql(
        env,
        'UPDATE users SET password=? WHERE id=? AND password=?',
        await passwordHash(env, password(data.password)),
        user.id,
        stored
      ),
      sql(env, 'DELETE FROM sessions WHERE owner=?', user.id),
    ]);
    check(result[0].meta.changes, 'Повторите вход', 409);
    return start(env, req, user.id);
  }
  if (action === 'key') {
    const key = 'sk-gz-' + random();
    const result = await sql(
      env,
      `INSERT INTO api_keys (id,owner,label,hint,digest) SELECT ?,?,?,?,?
      WHERE (SELECT COUNT(*) FROM api_keys WHERE owner=?)<20`,
      uuid(),
      user.id,
      text(data.label, 48),
      key.slice(-4),
      await hash(key),
      user.id
    ).run();
    check(result.meta.changes, 'Лимит: 20 личных ключей');
    return json({ key });
  }
  if (action === 'revoke') {
    await changed(sql(env, 'DELETE FROM api_keys WHERE id=? AND owner=?', text(data.id), user.id));
    return json({ ok: true });
  }
  check(user.role === 'admin', 'Доступ только для администратора', 403);
  if (action === 'invite') {
    const code = 'gz-' + random();
    await sql(
      env,
      'INSERT INTO invites(id,digest,quota,expires) VALUES(?,?,?,?)',
      uuid(),
      await hash(code),
      integer(data.quota),
      now() + WEEK
    ).run();
    return json({ code });
  }
  if (action === 'cancel') {
    await changed(sql(env, 'DELETE FROM invites WHERE id=? AND used_by IS NULL', text(data.id)));
    return json({ ok: true });
  }
  if (action === 'member') {
    const id = text(data.id),
      active = flag(data.enabled);
    const queries = [
      sql(
        env,
        "UPDATE users SET quota=?,enabled=? WHERE id=? AND role='user'",
        integer(data.quota),
        active,
        id
      ),
    ];
    if (!active)
      queries.push(
        sql(
          env,
          "DELETE FROM sessions WHERE owner=? AND owner IN (SELECT id FROM users WHERE role='user')",
          id
        )
      );
    check((await env.DB.batch(queries))[0].meta.changes, 'Участник не найден', 404);
    return json({ ok: true });
  }
}
export async function members(env: Env) {
  const users = await rows(
    env,
    `SELECT id,login,role,quota,enabled,created,coalesce(calls,0) AS calls
    FROM users LEFT JOIN daily ON owner=id AND day=? ORDER BY created DESC`,
    today()
  );
  const invites = await rows(
    env,
    `SELECT id,quota,created,expires,used_by FROM invites
    WHERE used_by IS NULL AND expires>unixepoch() ORDER BY created DESC`
  );
  return { users, invites };
}
