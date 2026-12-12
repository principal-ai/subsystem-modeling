import { describe, expect, test } from 'bun:test';
import {
  RESOURCE_DESCRIPTORS,
  parseResourceKey,
  resourceDescriptor,
  resourceLinks,
} from './resource-descriptors';

describe('resource descriptors', () => {
  test('every entry is filed under its own provider and type', () => {
    for (const [key, descriptor] of Object.entries(RESOURCE_DESCRIPTORS)) {
      expect(`${descriptor.provider}:${descriptor.resourceType}`).toBe(key);
    }
  });

  test('names a GitHub App and links to its public page', () => {
    expect(resourceDescriptor('github', 'app')?.noun).toBe('GitHub App');
    expect(
      resourceLinks({ provider: 'github', resourceType: 'app', name: 'acme-review-bot' }),
    ).toEqual([{ label: 'Public page', url: 'https://github.com/apps/acme-review-bot' }]);
  });

  test('a name cannot escape its place in the link', () => {
    const [link] = resourceLinks({ provider: 'github', resourceType: 'app', name: '../x?y' });
    expect(link?.url).toBe('https://github.com/apps/..%2Fx%3Fy');
  });

  test('an unknown kind has no descriptor and no links', () => {
    expect(resourceDescriptor('github', 'nope')).toBeUndefined();
    // Not an inherited Object member.
    expect(resourceDescriptor('constructor', '')).toBeUndefined();
    expect(resourceLinks({ provider: 'acme', resourceType: 'thing', name: 'x' })).toEqual([]);
  });
});

describe('parseResourceKey', () => {
  test('splits the three parts, keeping colons in the identifier', () => {
    expect(parseResourceKey('github:app:acme-review-bot')).toEqual({
      provider: 'github',
      resourceType: 'app',
      identifier: 'acme-review-bot',
    });
    expect(parseResourceKey('aws:arn:a:b:c')?.identifier).toBe('a:b:c');
  });

  test('rejects a key with a missing part', () => {
    for (const key of ['', 'github', 'github:app', 'github:app:', ':app:x', 'github::x']) {
      expect(parseResourceKey(key)).toBeUndefined();
    }
  });
});
