export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SETUP_TOKEN?: string;
  VAULT_KEY?: string;
}
export interface User {
  id: string;
  login: string;
  role: 'user' | 'admin';
  quota: number;
}
export type Form = Record<string, unknown>;
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function check(condition: unknown, message = 'Проверьте поля формы', status = 400): asserts condition {
  if (!condition) throw new ApiError(status, message);
}
export function text(value: unknown, max = 80) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
  return value.trim();
}
export function integer(value: unknown, min = 1, max = 100000) {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}
export function flag(value: unknown) {
  check(typeof value === 'boolean');
  return Number(value);
}
export const now = () => Math.floor(Date.now() / 1000);
export const today = () => new Date().toISOString().slice(0, 10);
export const uuid = () => crypto.randomUUID();
export function json(obj: unknown, status = 200, headers = {}) {
  return Response.json(obj, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}
export async function readJSON(source: Request | Response, limit = 512 * 1024): Promise<Form> {
  const reader = source.body?.getReader();
  check(reader, 'Нужен JSON');
  const decoder = new TextDecoder();
  let size = 0,
    raw = '';
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'Превышен размер JSON');
    }
    raw += decoder.decode(part.value, { stream: true });
  }
  let value;
  try {
    value = JSON.parse(raw + decoder.decode());
  } catch {
    throw new ApiError(400, 'Некорректный JSON');
  }
  check(value && typeof value === 'object' && !Array.isArray(value), 'Нужен объект JSON');
  return value;
}
export const sql = (env: Env, query: string, ...args: unknown[]) => env.DB.prepare(query).bind(...args);
export async function rows<T = Form>(env: Env, query: string, ...args: unknown[]) {
  return (await sql(env, query, ...args).all<T>()).results;
}
export async function changed(statement: D1PreparedStatement) {
  check(
    (await statement.run()).meta.changes,
    'Данные изменились или запись уже удалена. Обновите страницу.',
    409
  );
}
const bytes = new TextEncoder();
function encode(data: ArrayBuffer | Uint8Array) {
  return btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}
export const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const hash = async (value: string) =>
  encode(await crypto.subtle.digest('SHA-256', bytes.encode(value)));
export function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function vault(env: Env, purpose: string) {
  check(env.VAULT_KEY && /^[\w-]{43}$/.test(env.VAULT_KEY), 'Настройте секрет VAULT_KEY', 503);
  const master = await crypto.subtle.importKey('raw', decode(env.VAULT_KEY), 'HKDF', false, ['deriveBits']);
  return crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bytes.encode('gazyava/v1'), info: bytes.encode(purpose) },
    master,
    256
  );
}
export async function passwordHash(env: Env, password: string, salt = random()) {
  const pepper = await crypto.subtle.importKey(
    'raw',
    await vault(env, 'passwords'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const secret = await crypto.subtle.sign('HMAC', pepper, bytes.encode(`password:${password}`));
  const key = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: decode(salt), iterations: 100000 },
    key,
    256
  );
  return `${salt}.${encode(bits)}`;
}
async function aes(env: Env) {
  return crypto.subtle.importKey('raw', await vault(env, 'credentials'), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}
export async function seal(env: Env, value: string, context: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bytes.encode(context) },
    await aes(env),
    bytes.encode(value)
  );
  return `${encode(iv)}.${encode(encrypted)}`;
}
export async function unseal(env: Env, value: string, context: string) {
  const [nonce, data] = value.split('.');
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(nonce), additionalData: bytes.encode(context) },
    await aes(env),
    decode(data)
  );
  return new TextDecoder().decode(raw);
}
