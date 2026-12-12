/**
 * Find Studio's loopback HTTP bridge, starting Studio when it is not running.
 *
 * The probe is the same one `subsystem-model create` uses: release Studio
 * listens on 3045, the `electrobun dev` build on 3046, and
 * `PRINCIPAL_STUDIO_HTTP_PORT` pins either. Other local servers answer
 * `/health` with `status: ok` too, so Studio is recognised by its `graphify`
 * field.
 */

import { spawn } from 'node:child_process';
import { tryResolveViewerLaunch } from './viewer-launch.js';

const STUDIO_HTTP_PORTS = [3045, 3046] as const;

async function isStudioHealth(base: string): Promise<boolean> {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2_000) });
    if (!res.ok) return false;
    const json = (await res.json()) as { status?: unknown; graphify?: unknown };
    return json.status === 'ok' && json.graphify !== undefined;
  } catch {
    return false;
  }
}

/** Base URL of a running Studio bridge, or null when none answers. Not cached. */
export async function findStudioHttpBase(): Promise<string | null> {
  const pinned = process.env['PRINCIPAL_STUDIO_HTTP_PORT'];
  for (const port of pinned ? [pinned] : STUDIO_HTTP_PORTS) {
    const base = `http://127.0.0.1:${port}`;
    if (await isStudioHealth(base)) return base;
  }
  return null;
}

export type StudioBridge =
  | { ok: true; base: string; launched: boolean }
  | { ok: false; error: string };

/**
 * The running bridge, launching Studio and waiting for it when none answers.
 * The launched Studio is detached: it outlives this process.
 */
export async function ensureStudioHttpBase(
  options: { viewerDir?: string; timeoutMs?: number } = {},
): Promise<StudioBridge> {
  const running = await findStudioHttpBase();
  if (running) return { ok: true, base: running, launched: false };

  const resolved = tryResolveViewerLaunch(options.viewerDir);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const { launch } = resolved;
  const env = process.env as Record<string, string>;
  const child =
    launch.kind === 'installed'
      ? spawn(launch.bin, [], { env, stdio: 'ignore', detached: true })
      : spawn('bun', ['start'], { cwd: launch.dir, env, stdio: 'ignore', detached: true });
  let failure: string | null = null;
  child.on('error', (err) => {
    failure = err.message;
  });
  child.unref();

  const deadline = Date.now() + (options.timeoutMs ?? 90_000);
  while (Date.now() < deadline) {
    if (failure) return { ok: false, error: `Failed to launch Principal Studio: ${failure}` };
    const base = await findStudioHttpBase();
    if (base) return { ok: true, base, launched: true };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, error: 'Principal Studio did not start answering in time.' };
}
