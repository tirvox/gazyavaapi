import { ApiError, check, json, readJSON, rows, sql, today } from './common.ts';
import type { Env, User } from './common.ts';
import { account, authenticate, members, session } from './accounts.ts';
import { admin, dashboard, online, routeConfig, scheduled, visibleModels } from './providers.ts';
import { gateway } from './gateway.ts';

async function state(env: Env, user: User) {
  const keys = await rows(
    env,
    'SELECT id,label,hint,created FROM api_keys WHERE owner=? ORDER BY created DESC',
    user.id
  );
  const stats = await rows(
    env,
    `SELECT * FROM daily WHERE owner=? AND day>=date('now','-89 days') ORDER BY day`,
    user.id
  );
  const models = visibleModels(await online(env));
  return json({ user, keys, stats, models, today: today() });
}
async function handle(req: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(req.url),
    path = url.pathname.replace(/\/+$/, '');
  if (path.startsWith('/v1/')) return gateway(env, req, ctx, path);
  if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
  const action = path.slice(5);
  if (req.method === 'GET') {
    if (action === 'session') {
      try {
        return json({ user: await session(env, req) });
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        const owner = await sql(env, "SELECT 1 FROM users WHERE role='admin'").first();
        return json({ user: null, setup: !owner });
      }
    }
    const user = await session(env, req);
    if (action === 'state') return state(env, user);
    if (action === 'history') {
      if (url.searchParams.get('all') === '1') {
        check(user.role === 'admin', 'Доступ только для администратора', 403);
        return json(
          await rows(
            env,
            `SELECT requests.*,login FROM requests JOIN users ON owner=users.id ORDER BY started DESC, requests.rowid DESC LIMIT 50`
          )
        );
      }
      return json(
        await rows(
          env,
          `SELECT id,model,endpoint,started,duration,status,input,output FROM requests
        WHERE owner=? ORDER BY started DESC LIMIT 50`,
          user.id
        )
      );
    }
    check(user.role === 'admin', 'Доступ только для администратора', 403);
    if (action === 'route-config') return json(await routeConfig(env));
    if (action === 'members') return json(await members(env));
    if (action === 'providers') return json(await dashboard(env));
    throw new ApiError(404, 'Раздел не найден');
  }
  check(req.method === 'POST', 'Метод не поддерживается', 405);
  check(
    req.headers.get('origin') === url.origin &&
      req.headers.get('content-type')?.split(';')[0] === 'application/json',
    'Используйте панель на том же домене',
    403
  );
  const data = await readJSON(req);
  if (['login', 'register', 'logout'].includes(action)) return authenticate(env, req, action, data);
  const user = await session(env, req);
  const result = await account(env, req, user, action, data);
  if (result) return result;
  check(user.role === 'admin', 'Доступ только для администратора', 403);
  return admin(env, action, data);
}
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    try {
      return await handle(req, env, ctx);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 500;
      const message =
        e instanceof ApiError ? e.message : 'Внутренняя ошибка. Проверьте миграции D1 и секреты Worker.';
      return json(
        {
          error: {
            message,
            type:
              status === 401
                ? 'authentication_error'
                : status === 429
                  ? 'rate_limit_error'
                  : status >= 500
                    ? 'server_error'
                    : 'invalid_request_error',
            code: status,
          },
        },
        status
      );
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await scheduled(env);
  },
} satisfies ExportedHandler<Env>;
