-- Keep 0001 and any existing template data intact.
CREATE TABLE invites (
  id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, quota INTEGER NOT NULL CHECK(quota > 0),
  expires INTEGER NOT NULL, used_by TEXT, created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
  enabled INTEGER NOT NULL DEFAULT 1, quota INTEGER NOT NULL, invite TEXT UNIQUE,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((login='tirvox' AND role='admin' AND invite IS NULL) OR
         (login<>'tirvox' AND role='user' AND invite IS NOT NULL AND quota > 0))
);
CREATE TRIGGER redeem AFTER INSERT ON users WHEN NEW.invite IS NOT NULL BEGIN
  UPDATE invites SET used_by=NEW.login WHERE id=NEW.invite AND used_by IS NULL AND expires>unixepoch();
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invite unavailable') END;
END;
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
);
CREATE INDEX sessions_owner ON sessions(owner);
CREATE TABLE auth_attempts (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), label TEXT NOT NULL,
  hint TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX api_keys_owner ON api_keys(owner);
CREATE TABLE providers (
  id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, base TEXT NOT NULL,
  enabled INTEGER NOT NULL, priority INTEGER NOT NULL, models TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]', auto INTEGER NOT NULL DEFAULT 0,
  synced INTEGER, sync_error TEXT, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE credentials (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  label TEXT NOT NULL, hint TEXT NOT NULL, secret TEXT NOT NULL, fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, available INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
  issue TEXT, balance TEXT, checked INTEGER, UNIQUE(provider,fingerprint)
);
CREATE TABLE daily (
  owner TEXT NOT NULL REFERENCES users(id), day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(owner,day)
) WITHOUT ROWID;
CREATE TABLE requests (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), model TEXT NOT NULL,
  endpoint TEXT NOT NULL, started INTEGER NOT NULL, status INTEGER NOT NULL,
  duration INTEGER NOT NULL, attempts TEXT NOT NULL, input INTEGER, output INTEGER
);
CREATE INDEX recent ON requests(owner,started DESC);
CREATE INDEX all_recent ON requests(started DESC);
