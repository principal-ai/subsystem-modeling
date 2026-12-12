/**
 * `principal-ai package-graph` — a repo's packages and the dependencies
 * between them, read from its `package.json` files.
 *
 * Nothing is authored and nothing leaves the machine: `scan` reads the working
 * tree and prints what the manifests declare.
 */

import { writeFileSync } from 'node:fs';
import { Command } from 'commander';
import { scanPackageGraph } from '../lib/package-graph-scan.js';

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

  return command;
}
