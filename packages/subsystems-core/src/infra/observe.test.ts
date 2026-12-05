import { describe, expect, test } from 'bun:test';
import {
  observeCloudflare,
  parseWranglerAuthToken,
  resolveCloudflareAccount,
  withoutUnknownOverwrites,
} from './observe';

const TOKEN = 'cf_test_token_0123456789abcdefghij';
const ACCOUNT = 'a'.repeat(32);
const NOW = () => new Date('2026-12-05T12:00:00.000Z');

type Route = { status?: number; result?: unknown; errors?: Array<{ code: number; message: string }> };

/** A Cloudflare API stand-in: path → answer. Records what it was asked. */
function fakeCloudflare(routes: Record<string, Route>) {
  const seen: Array<{ method: string; path: string; authorization: string | null }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/client/v4', '');
    seen.push({
      method: init?.method ?? 'GET',
      path,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    const route = routes[`${path}${url.search}`] ?? routes[path];
    if (!route) {
      return Response.json(
        { success: false, errors: [{ code: 10007, message: 'not found' }] },
        { status: 404 },
      );
    }
    const status = route.status ?? 200;
    return Response.json(
      { success: status < 400, result: route.result ?? null, errors: route.errors ?? [] },
      { status },
    );
  }) as typeof fetch;
  return { fetchImpl, seen };
}

describe('resolveCloudflareAccount', () => {
  test('one visible account that can read Workers is accepted', async () => {
    const { fetchImpl } = fakeCloudflare({
      '/accounts': { result: [{ id: ACCOUNT, name: 'Acme' }] },
      [`/accounts/${ACCOUNT}/workers/subdomain`]: { result: { subdomain: 'acme' } },
    });
    expect(await resolveCloudflareAccount({ token: TOKEN }, { fetch: fetchImpl })).toEqual({
      ok: true,
      accountId: ACCOUNT,
      account: 'Acme',
    });
  });

  test('several accounts: the caller has to choose', async () => {
    const other = 'b'.repeat(32);
    const { fetchImpl } = fakeCloudflare({
      '/accounts': { result: [{ id: ACCOUNT, name: 'Acme' }, { id: other, name: 'Other' }] },
    });
    const result = await resolveCloudflareAccount({ token: TOKEN }, { fetch: fetchImpl });
    expect(result).toMatchObject({ ok: false, accounts: [{ id: ACCOUNT }, { id: other }] });
  });

  test('a token that cannot read Workers is refused with the reason', async () => {
    const { fetchImpl } = fakeCloudflare({
      '/accounts': { result: [{ id: ACCOUNT, name: 'Acme' }] },
      [`/accounts/${ACCOUNT}/workers/subdomain`]: {
        status: 403,
        errors: [{ code: 10000, message: 'Authentication error' }],
      },
    });
    const result = await resolveCloudflareAccount({ token: TOKEN }, { fetch: fetchImpl });
    expect(result).toEqual({
      ok: false,
      error: 'The token cannot read Workers on that account: Authentication error',
    });
  });

  test('a malformed account id is refused before asking anyone', async () => {
    const { fetchImpl, seen } = fakeCloudflare({});
    const result = await resolveCloudflareAccount(
      { token: TOKEN, accountId: 'nope' },
      { fetch: fetchImpl },
    );
    expect(result.ok).toBe(false);
    expect(seen).toEqual([]);
  });
});

describe('observeCloudflare', () => {
  const access = { token: TOKEN, accountId: ACCOUNT };

  test('deployed, not-found, unknown and skipped are told apart, and nothing but reads is sent', async () => {
    const { fetchImpl, seen } = fakeCloudflare({
      [`/accounts/${ACCOUNT}/workers/scripts/api/subdomain`]: { result: { enabled: true } },
      [`/accounts/${ACCOUNT}/workers/subdomain`]: { result: { subdomain: 'acme' } },
      [`/accounts/${ACCOUNT}/workers/scripts/api/deployments`]: {
        result: {
          deployments: [{ created_on: '2026-12-01T08:00:00Z', versions: [{ version_id: 'v-123' }] }],
        },
      },
      [`/accounts/${ACCOUNT}/r2/buckets/blobs`]: {
        status: 403,
        errors: [{ code: 10000, message: 'Authentication error' }],
      },
    });
    const result = await observeCloudflare(
      [
        'cloudflare:worker:api',
        'cloudflare:worker:gone',
        'cloudflare:r2_bucket:blobs',
        'cloudflare:hyperdrive:pg',
        'aws:lambda:ignored',
        'cloudflare:worker:api',
      ],
      access,
      { fetch: fetchImpl, now: NOW },
    );

    expect(result.observations).toEqual([
      {
        resourceKey: 'cloudflare:worker:api',
        status: 'deployed',
        liveUrls: ['https://api.acme.workers.dev'],
        consoleUrl: `https://dash.cloudflare.com/${ACCOUNT}/workers/services/view/api/production`,
        version: 'v-123',
        deployedAt: '2026-12-01T08:00:00.000Z',
        observedAt: '2026-12-05T12:00:00.000Z',
        source: 'cloudflare-api',
      },
      {
        resourceKey: 'cloudflare:worker:gone',
        status: 'not-found',
        observedAt: '2026-12-05T12:00:00.000Z',
        source: 'cloudflare-api',
      },
      {
        resourceKey: 'cloudflare:r2_bucket:blobs',
        status: 'unknown',
        observedAt: '2026-12-05T12:00:00.000Z',
        source: 'cloudflare-api',
      },
    ]);
    expect(result.skipped).toEqual([
      { resourceKey: 'cloudflare:hyperdrive:pg', reason: 'hyperdrive is not checked yet' },
    ]);
    expect(result.failure).toBe('r2 bucket: Authentication error');
    expect(seen.every((call) => call.method === 'GET')).toBe(true);
    expect(seen.every((call) => call.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  test('an unreachable API reads as unknown, never as not-found', async () => {
    const failing = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const result = await observeCloudflare(['cloudflare:worker:api'], access, {
      fetch: failing,
      now: NOW,
    });
    expect(result.observations.map((o) => o.status)).toEqual(['unknown']);
    expect(result.failure).toBe('worker: could not reach the Cloudflare API');
  });
});

describe('withoutUnknownOverwrites', () => {
  test('an unknown is kept only when nothing is known about the resource', () => {
    const at = { observedAt: '2026-12-05T12:00:00.000Z', source: 'cloudflare-api' };
    const kept = withoutUnknownOverwrites(
      [
        { resourceKey: 'a', status: 'unknown', ...at },
        { resourceKey: 'b', status: 'unknown', ...at },
        { resourceKey: 'c', status: 'not-found', ...at },
      ],
      new Set(['a', 'c']),
    );
    expect(kept.map((o) => o.resourceKey)).toEqual(['b', 'c']);
  });
});

describe('parseWranglerAuthToken', () => {
  test('an OAuth login and an API token are usable', () => {
    const oauth = `${'x'.repeat(40)}.${'y'.repeat(40)}`;
    expect(parseWranglerAuthToken(JSON.stringify({ type: 'oauth', token: oauth }))).toEqual({
      type: 'oauth',
      token: oauth,
    });
    expect(parseWranglerAuthToken(JSON.stringify({ type: 'api_token', token: TOKEN }))).toEqual({
      type: 'api_token',
      token: TOKEN,
    });
  });

  test('a global API key, a logged-out answer and noise are not', () => {
    expect(parseWranglerAuthToken(JSON.stringify({ type: 'api_key', key: 'k', email: 'e' }))).toBeNull();
    expect(parseWranglerAuthToken('Not logged in.')).toBeNull();
    expect(parseWranglerAuthToken(JSON.stringify({ type: 'oauth', token: 'short' }))).toBeNull();
    expect(
      parseWranglerAuthToken(JSON.stringify({ type: 'oauth', token: `${'x'.repeat(30)}\r\nX-Evil: 1` })),
    ).toBeNull();
  });
});
