import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configGraph, requestGraph } from '../public/route-map.js';

const attempt = {
  provider: 'North',
  providerId: 'p',
  key: 'Account',
  keyId: 'k',
  hint: '1234',
  model: 'base',
  status: 200,
  issue: '',
};
const row = (owner, ...attempts) => ({
  owner,
  login: owner,
  model: 'fast',
  status: 200,
  attempts: JSON.stringify(attempts),
});
const connected = (graph, from, to) =>
  [...graph.edges.values()].some((edge) => edge.from === from && edge.to === to);

test('map counts incoming requests, highlights the final attempt and keeps users separate', () => {
  const failed = { ...attempt, keyId: 'k2', status: 429, issue: 'HTTP 429' };
  const retry = { ...attempt, provider: 'South', providerId: 'q', keyId: 'k3', model: 'other' };
  const g = requestGraph([row('alice', failed, { ...failed, keyId: 'k4' }, retry), row('bob', attempt)]);
  assert.equal(g.groups.user.size, 2);
  assert.equal(g.groups.provider.get('p').count, 2);
  assert.equal(g.groups.target.get('base').count, 2);
  assert.equal(g.groups.key.size, 4);
  assert.equal(g.groups.key.get('k2').state, 'bad');
  assert.equal(g.groups.provider.get('q').state, 'ok');
  assert.deepEqual(
    [...g.edges.values()].filter((e) => e.hot).map((e) => [e.from.id, e.to.id]),
    [
      ['alice', 'fast'],
      ['fast', 'q'],
      ['q', 'k3'],
      ['k3', 'other'],
    ]
  );
  assert.equal(connected(g, g.groups.key.get('k2'), g.groups.target.get('other')), false);
});

test('map reads older rows and keeps ambiguous key hints separate', () => {
  const legacy = { ...attempt, keyId: undefined, providerId: undefined };
  const old = row('alice', legacy);
  const g = requestGraph([row('alice', attempt), old]);
  assert.equal(g.groups.provider.size, 1);
  assert.equal(g.groups.key.get('k').count, 2);
  const mixed = requestGraph([row('alice', attempt), row('bob', { ...attempt, keyId: 'k2' }), old]);
  assert.equal(mixed.groups.key.size, 3);
  assert.equal(mixed.groups.key.get('k').count, 1);
  assert.equal(requestGraph([old]).groups.key.size, 1);
  assert.equal(requestGraph([]).nodes.length, 0);
});

test('configured map respects exact IDs, disabled users, cooldowns, missing keys and aliases', () => {
  const users = [
    { id: 'a', login: 'alice', enabled: 1 },
    { id: 'b', login: 'bob', enabled: 0 },
  ];
  const p = {
    id: 'p',
    name: 'North',
    enabled: 1,
    models: ['base'],
    aliases: [
      { id: 'fast', model: 'base' },
      { id: 'gone', model: 'absent' },
    ],
    keys: [{ id: 'k', enabled: 1, available: 0 }],
  };
  const q = {
    ...p,
    id: 'q',
    name: 'South',
    models: ['fast'],
    aliases: [],
    keys: [{ id: 'k2', enabled: 1, available: Date.now() / 1000 + 60 }],
  };
  const g = configGraph(users, [p, q], 'fast');
  assert.equal(g.groups.provider.size, 1);
  assert.equal(g.groups.provider.get('q').state, 'paused');
  assert.deepEqual([...g.groups.target.keys()], ['fast']);
  assert.equal(connected(g, g.groups.user.get('b'), g.groups.model.get('fast')), false);
  const alias = configGraph(users, [p, { ...q, enabled: 0 }]);
  assert.equal(alias.groups.key.get('k2').state, 'off');
  assert.equal(alias.groups.model.has('gone'), false);
  assert.ok(connected(alias, alias.groups.model.get('fast'), alias.groups.provider.get('p')));
  assert.ok(connected(alias, alias.groups.key.get('k'), alias.groups.target.get('base')));
  const missing = configGraph(users, [{ ...p, keys: [] }]);
  assert.equal(missing.groups.provider.get('p').state, 'bad');
  assert.equal(connected(missing, missing.groups.user.get('a'), missing.groups.model.get('fast')), false);
});
