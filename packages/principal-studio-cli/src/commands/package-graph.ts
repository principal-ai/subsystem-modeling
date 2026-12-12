/**
 * `principal-ai package-graph` — a repo's packages and the dependencies
 * between them, read from its `package.json` files.
 *
 * Nothing is authored and nothing leaves the machine: `scan` reads the working
 * tree and prints what the manifests declare; `create` hands the same reading
 * to Principal Studio, which stores it and shows it in a tab.
 */

import { writeFileSync } from 'node:fs';
import { Command } from 'commander';
import { scanPackageGraph } from '../lib/package-graph-scan.js';
import { ensureStudioHttpBase } from '../lib/studio-http.js';

interface ScanOptions {
  json?: boolean;
  out?: string;
  internalOnly?: boolean;
  title?: string;
}

export function createPackageGraphCommand(): Command {
  const command = new Command('package-graph').description(
    "Read a repo's package.json files into a package dependency graph",
  );

  command
    .command('scan')
    .description('Build the package graph for a working tree and print it')
    .argument('[dir]', 'Repo to scan', '.')
    .option('--json', 'Print the graph model as JSON instead of a summary')
    .option('--out <file>', 'Write the graph model as JSON to a file')
    .option('--internal-only', 'Leave third-party packages out')
    .option('--title <title>', 'Title for the graph (defaults to the repo name)')
    .action((dir: string, options: ScanOptions) => {
      const scan = scanPackageGraph(dir, {
        ...(options.title ? { title: options.title } : {}),
        ...(options.internalOnly ? { internalOnly: true } : {}),
      });
      if (scan.manifestCount === 0) {
        process.stderr.write(`No package.json found under ${scan.repoDir}\n`);
        process.exitCode = 1;
        return;
      }

      const json = `${JSON.stringify(scan.model, null, 2)}\n`;
      if (options.out) writeFileSync(options.out, json);
      if (options.json) {
        process.stdout.write(json);
        return;
      }

      const { packages, dependencies } = scan.model;
      const local = packages.filter((p) => !p.external);
      const byId = new Map(packages.map((p) => [p.id, p]));
      const drifted = dependencies.filter((d) => d.drift);
      const lines = [
        `${scan.model.title ?? 'packages'}: ${local.length} packages, ` +
          `${packages.length - local.length} external, ${dependencies.length} dependencies`,
        '',
        ...local.map((p) => `  ${p.name}${p.version ? ` ${p.version}` : ''}  ${p.path ?? ''}`),
      ];
      if (drifted.length > 0) {
        lines.push('', `${drifted.length} declared range${drifted.length === 1 ? '' : 's'} not accepting the sibling version on disk:`);
        for (const d of drifted) {
          const from = byId.get(d.from);
          const to = byId.get(d.to);
          lines.push(`  ${from?.name} → ${to?.name}@${d.range}  (on disk ${to?.version})`);
        }
      }
      if (scan.skipped.length > 0) {
        lines.push('', `${scan.skipped.length} manifest${scan.skipped.length === 1 ? '' : 's'} skipped:`);
        for (const s of scan.skipped) lines.push(`  ${s.path}: ${s.reason}`);
      }
      if (options.out) lines.push('', `Wrote ${options.out}`);
      process.stdout.write(`${lines.join('\n')}\n`);
    });

  command
    .command('create')
    .description('Scan a working tree and open its package graph in Principal Studio')
    .argument('[dir]', 'Repo to scan', '.')
    .option('--internal-only', 'Leave third-party packages out')
    .option('--title <title>', 'Title for the graph (defaults to the repo name)')
    .option('--no-open', 'Store the graph without opening its tab')
    .option(
      '--viewer-dir <path>',
      'Path to the @principal-ai/subsystems-studio package (overrides PRINCIPAL_STUDIO_DIR)',
    )
    .action(async (dir: string, options: CreateOptions) => {
      const scan = scanPackageGraph(dir, {
        ...(options.title ? { title: options.title } : {}),
        ...(options.internalOnly ? { internalOnly: true } : {}),
      });
      if (scan.manifestCount === 0) {
        process.stderr.write(`No package.json found under ${scan.repoDir}\n`);
        process.exitCode = 1;
        return;
      }

      const bridge = await ensureStudioHttpBase(
        options.viewerDir ? { viewerDir: options.viewerDir } : {},
      );
      if (!bridge.ok) {
        process.stderr.write(`${bridge.error}\n`);
        process.exitCode = 1;
        return;
      }
      if (bridge.launched) process.stderr.write('Launched Principal Studio.\n');

      const saved = await postJson<{ created?: boolean; packageGraph?: { id: string; title: string } }>(
        `${bridge.base}/api/package-graphs`,
        {
          model: scan.model,
          repoPath: scan.repoDir,
          ...(scan.repoKey ? { repoKey: scan.repoKey } : {}),
          ...(options.title ? { title: options.title } : {}),
          scannedAt: new Date().toISOString(),
        },
      );
      if (!saved.ok) {
        process.stderr.write(
          saved.status === 404
            ? 'This Principal Studio does not know about package graphs yet; update it and try again.\n'
            : `Studio did not store the package graph: ${saved.error}\n`,
        );
        process.exitCode = 1;
        return;
      }
      if (!saved.json.packageGraph) {
        process.stderr.write('Studio answered without a package graph; is it up to date?\n');
        process.exitCode = 1;
        return;
      }
      const { id, title } = saved.json.packageGraph;

      let opened = false;
      if (options.open !== false) {
        const result = await postJson(`${bridge.base}/api/package-graphs/${encodeURIComponent(id)}/open`);
        opened = result.ok;
        if (!result.ok) process.stderr.write(`Stored, but could not open the tab: ${result.error}\n`);
      }

      const { packages, dependencies } = scan.model;
      const local = packages.filter((p) => !p.external).length;
      const drifted = dependencies.filter((d) => d.drift).length;
      process.stdout.write(
        `${saved.json.created ? 'Created' : 'Updated'} package graph ${id} (${title}): ` +
          `${local} packages, ${packages.length - local} external, ${dependencies.length} dependencies` +
          `${drifted > 0 ? `, ${drifted} drifted` : ''}` +
          `${opened ? '. Opened in Principal Studio.' : '.'}\n`,
      );
    });

  return command;
}

interface CreateOptions {
  internalOnly?: boolean;
  title?: string;
  /** Commander sets this to false for `--no-open`. */
  open?: boolean;
  viewerDir?: string;
}

/** POST JSON to Studio's bridge and read its `{ ok, error? }` envelope. */
async function postJson<T extends object = Record<string, never>>(
  url: string,
  body?: unknown,
): Promise<{ ok: true; json: T } | { ok: false; error: string; status?: number }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      ...(body !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json()) as T & { ok?: boolean; error?: string };
    if (!res.ok || json.ok !== true) {
      return { ok: false, error: json.error ?? `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, json };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
