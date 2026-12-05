import { describe, expect, test } from 'bun:test';
import { observeNeon, resolveNeonAccount } from './observe';

const KEY = `napi_${'k'.repeat(64)}`;
const NOW = () => new Date('2026-12-05T12:00:00.000Z');

type Route = { status?: number; body: unknown };

/** A Neon API stand-in: path (with query, when given) → answer. */
function fakeNeon(routes: Record<string, Route>) {
  const seen: Array<{ method: string; path: string; authorization: string | null }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://console.neon.tech');
    const path = url.pathname.replace('/api/v2', '');
    seen.push({
      method: init?.method ?? 'GET',
      path: `${path}${url.search}`,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    const route = routes[`${path}${url.search}`] ?? routes[path];
    if (!route) return Response.json({ code: '', message: 'not found' }, { status: 404 });
    return Response.json(route.body, { status: route.status ?? 200 });
  }) as typeof fetch;
  return { fetchImpl, seen };
}

const branches = (projectId: string) => ({
  [`/projects/${projectId}/branches`]: {
    body: { branches: [{ id: 'br-dev', default: false }, { id: 'br-main', default: true }] },
  },
});
const databases = (projectId: string, names: string[]) => ({
  [`/projects/${projectId}/branches/br-main/databases`]: {
    body: { databases: names.map((name) => ({ name })) },
  },
});

describe('resolveNeonAccount', () => {
  test('a key that can list projects is accepted, named after its owner', async () => {
    const { fetchImpl, seen } = fakeNeon({
      '/projects': { body: { projects: [] } },
      '/users/me': { body: { name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' } },
    });
    expect(await resolveNeonAccount({ token: KEY }, { fetch: fetchImpl })).toEqual({
      ok: true,
      account: 'Ada Lovelace',
    });
    expect(seen.every((call) => call.method === 'GET')).toBe(true);
    expect(seen.every((call) => call.authorization === `Bearer ${KEY}`)).toBe(true);
  });

  test('a personal key in one organization uses that organization', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=1': { status: 400, body: { code: '', message: 'org_id is required' } },
      '/projects?limit=1&org_id=org-acme-1': { body: { projects: [] } },
      '/users/me/organizations': { body: { organizations: [{ id: 'org-acme-1', name: 'Acme' }] } },
    });
    expect(await resolveNeonAccount({ token: KEY }, { fetch: fetchImpl })).toEqual({
      ok: true,
      orgId: 'org-acme-1',
      account: 'Acme',
    });
  });

  test('several organizations: the caller has to choose', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=1': { status: 400, body: { code: '', message: 'org_id is required' } },
      '/users/me/organizations': {
        body: { organizations: [{ id: 'org-a', name: 'A' }, { id: 'org-b', name: 'B' }] },
      },
    });
    const result = await resolveNeonAccount({ token: KEY }, { fetch: fetchImpl });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.accounts).toEqual([
      { id: 'org-a', name: 'A' },
      { id: 'org-b', name: 'B' },
    ]);
  });

  test('a chosen organization is used and named', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=1&org_id=org-b': { body: { projects: [] } },
      '/organizations/org-b': { body: { id: 'org-b', name: 'B' } },
    });
    expect(await resolveNeonAccount({ token: KEY, orgId: 'org-b' }, { fetch: fetchImpl })).toEqual({
      ok: true,
      orgId: 'org-b',
      account: 'B',
    });
  });

  test('a rejected key says so, and never echoes the key', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects': { status: 401, body: { code: '', message: 'authentication failed' } },
    });
    const result = await resolveNeonAccount({ token: KEY }, { fetch: fetchImpl });
    expect(result).toEqual({ ok: false, error: 'Neon rejected the key: authentication failed' });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  test('a malformed organization id is refused before any request', async () => {
    const { fetchImpl, seen } = fakeNeon({});
    const result = await resolveNeonAccount({ token: KEY, orgId: 'Not An Org' }, { fetch: fetchImpl });
    expect(result.ok).toBe(false);
    expect(seen).toEqual([]);
  });
});

describe('observeNeon', () => {
  test('a database named after its project is deployed; the search is matched exactly', async () => {
    const { fetchImpl, seen } = fakeNeon({
      '/projects?limit=100&search=openbot': {
        body: {
          projects: [
            { id: 'old-moon-1', name: 'openbot-staging' },
            { id: 'calm-sea-2', name: 'openbot' },
          ],
        },
      },
    });
    const result = await observeNeon(
      ['neon:database:openbot', 'cloudflare:worker:openbot', 'neon:role:app'],
      { token: KEY },
      { fetch: fetchImpl, now: NOW },
    );
    expect(result.observations).toEqual([
      {
        resourceKey: 'neon:database:openbot',
        status: 'deployed',
        resourceId: 'calm-sea-2',
        consoleUrl: 'https://console.neon.tech/app/projects/calm-sea-2',
        observedAt: '2026-12-05T12:00:00.000Z',
        source: 'neon-api',
      },
    ]);
    expect(result.skipped).toEqual([{ resourceKey: 'neon:role:app', reason: 'role is not checked yet' }]);
    expect(result.failure).toBeUndefined();
    expect(seen.every((call) => call.method === 'GET')).toBe(true);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  test('a project can be named by id, and the organization is passed along', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=100&search=calm-sea-2&org_id=org-acme-1': {
        body: { projects: [{ id: 'calm-sea-2', name: 'whatever' }] },
      },
    });
    const result = await observeNeon(
      ['neon:project:calm-sea-2'],
      { token: KEY, orgId: 'org-acme-1' },
      { fetch: fetchImpl, now: NOW },
    );
    expect(result.observations[0]).toMatchObject({ status: 'deployed', resourceId: 'calm-sea-2' });
  });

  test('project/database looks on the default branch', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=100&search=shop': { body: { projects: [{ id: 'p1', name: 'shop' }] } },
      '/projects?limit=100&search=nope': { body: { projects: [] } },
      ...branches('p1'),
      ...databases('p1', ['neondb', 'orders']),
    });
    const result = await observeNeon(
      ['neon:database:shop/orders', 'neon:database:shop/missing', 'neon:database:nope/orders'],
      { token: KEY },
      { fetch: fetchImpl, now: NOW },
    );
    expect(result.observations.map((o) => [o.resourceKey, o.status, o.resourceId])).toEqual([
      ['neon:database:shop/orders', 'deployed', 'p1/orders'],
      ['neon:database:shop/missing', 'not-found', undefined],
      ['neon:database:nope/orders', 'not-found', undefined],
    ]);
  });

  test('a lone name that is no project is looked for as a database in each project', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects?limit=100&search=orders': { body: { projects: [] } },
      '/projects?limit=100&search=ghost': { body: { projects: [] } },
      '/projects?limit=21': { body: { projects: [{ id: 'p1', name: 'a' }, { id: 'p2', name: 'b' }] } },
      ...branches('p1'),
      ...databases('p1', ['neondb']),
      ...branches('p2'),
      ...databases('p2', ['orders']),
    });
    const result = await observeNeon(
      ['neon:database:orders', 'neon:database:ghost'],
      { token: KEY },
      { fetch: fetchImpl, now: NOW },
    );
    expect(result.observations.map((o) => [o.status, o.resourceId])).toEqual([
      ['deployed', 'p2/orders'],
      ['not-found', undefined],
    ]);
  });

  test('not found is not claimed when a project could not be read or there are too many', async () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `p${i}`, name: `n${i}` }));
    const empty = Object.assign(
      {},
      ...many.map((p) => ({ ...branches(p.id), ...databases(p.id, ['neondb']) })),
    );
    const tooMany = fakeNeon({
      '/projects?limit=100&search=orders': { body: { projects: [] } },
      '/projects?limit=21': { body: { projects: many } },
      ...empty,
    });
    const first = await observeNeon(['neon:database:orders'], { token: KEY }, { fetch: tooMany.fetchImpl, now: NOW });
    expect(first.observations[0]?.status).toBe('unknown');
    expect(first.failure).toContain('project/database');

    const unreadable = fakeNeon({
      '/projects?limit=100&search=orders': { body: { projects: [] } },
      '/projects?limit=21': { body: { projects: [{ id: 'p1', name: 'a' }] } },
      '/projects/p1/branches': { status: 403, body: { code: '', message: 'forbidden' } },
    });
    const second = await observeNeon(['neon:database:orders'], { token: KEY }, { fetch: unreadable.fetchImpl, now: NOW });
    expect(second.observations[0]?.status).toBe('unknown');
    expect(second.failure).toBe('database: forbidden');
  });

  test('a failed request is unknown, with the reason', async () => {
    const { fetchImpl } = fakeNeon({
      '/projects': { status: 401, body: { code: '', message: 'authentication failed' } },
    });
    const result = await observeNeon(['neon:project:x'], { token: KEY }, { fetch: fetchImpl, now: NOW });
    expect(result.observations).toEqual([
      { resourceKey: 'neon:project:x', status: 'unknown', observedAt: '2026-12-05T12:00:00.000Z', source: 'neon-api' },
    ]);
    expect(result.failure).toBe('project: authentication failed');
  });
});
