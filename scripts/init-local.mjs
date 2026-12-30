import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

if (!existsSync('.dev.vars')) {
  const secret = () => randomBytes(32).toString('base64url');
  writeFileSync('.dev.vars', `VAULT_KEY=${secret()}\nSETUP_TOKEN=${secret()}\n`, { flag: 'wx', mode: 0o600 });
  console.log('Для активации tirvox используйте SETUP_TOKEN из локального .dev.vars');
}
