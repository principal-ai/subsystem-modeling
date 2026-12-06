import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

/** The only packages the layout entry may load when it runs. */
const ALLOWED = [/^elkjs(\/|$)/, /^@principal-ai\/subsystems-core$/];

describe('the layout entry', () => {
  test('loads nothing but the layout engine and core', async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, 'layout.ts')],
      packages: 'external',
      target: 'browser',
    });
    expect(built.success).toBe(true);
    const code = await built.outputs[0].text();
    const loaded = new Set<string>();
    for (const match of code.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\brequire\(["']([^"']+)["']\)/g)) {
      loaded.add(match[1] ?? match[2] ?? match[3]);
    }
    const unexpected = [...loaded].filter((name) => !ALLOWED.some((ok) => ok.test(name)));
    expect(unexpected).toEqual([]);
    expect(loaded.size).toBeGreaterThan(0);
  });
});
