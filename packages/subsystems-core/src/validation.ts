/**
 * Cross-field validation for a subsystem model document.
 *
 * These are the rules the JSON Schema (`schemas/subsystem-model.schema.json`)
 * cannot express — anything that spans fields or arrays: alias uniqueness,
 * referential integrity between trails and components, and the
 * `module` implies `file` invariant. Structural checks (types, `required`,
 * enums, ranges, closed objects) belong to the schema and are enforced per
 * surface; this module owns only what the schema can't.
 *
 * Pure and dependency-free (browser-safe) — no JSON Schema validator here.
 */

import { isUnbuiltStep } from './types/subsystem-model';
import type {
  SubsystemModelDocument,
  SubsystemComponent,
  SubsystemSourceSpan,
  SubsystemTrail,
} from './types/subsystem-model';

export interface SubsystemValidationProblem {
  /** JSON-pointer-ish location, e.g. `/components/2` or `/trails/0/steps/0/from`. */
  path: string;
  message: string;
}

function isUngrounded(c: SubsystemComponent): boolean {
  // Deprecated components are exempt: the file is a historical pointer to
  // source that is gone, so it cannot resolve and its absence is not an
  // inconsistency. Components proposed for addition are exempt too: the file says where
  // the code is meant to live, and may be empty until that is decided.
  return c.construct === 'external' || c.deprecated === true || c.status === 'proposed-add';
}

/**
 * `file` is a path *inside the repo named by `purl`* — it resolves against that
 * checkout, never against an installed artifact. `node_modules/` is installed,
 * gitignored, and its layout depends on hoisting, so a claim anchored there can
 * never resolve and is unverifiable by construction.
 *
 * Such a component is a third-party dependency: model it as `construct:
 * 'external'` with `purl: 'pkg:npm/<package>'` and no file. Applies to externals
 * too — they carry no file by design, so an install path there is dead weight
 * that draws a link nothing can open.
 *
 * The same rule covers trail step files — a seam into an external belongs
 * at the call site in the caller, which *is* in the repo.
 */
function mentionsNodeModules(path: string): boolean {
  return /(^|\/)node_modules(\/|$)/.test(path);
}

/**
 * A span's range must be ordered: `endLine >= startLine`. The schema enforces
 * that each line is a positive integer but cannot compare two fields, so the
 * ordering rule lives here. `owner` prefixes the message (e.g.
 * `component "save"`).
 */
function spanRangeProblem(
  span: SubsystemSourceSpan | undefined,
  path: string,
  owner: string,
): SubsystemValidationProblem | null {
  if (!span) return null;
  if (span.endLine < span.startLine) {
    return {
      path,
      message: `${owner}: span endLine ${span.endLine} precedes startLine ${span.startLine} — a span range must be ordered (endLine >= startLine).`,
    };
  }
  return null;
}

/**
 * Validate the cross-field rules of a subsystem model document. Returns an
 * empty array when the document is consistent.
 */
export function validateSubsystemModelCrossField(
  doc: SubsystemModelDocument,
): SubsystemValidationProblem[] {
  const problems: SubsystemValidationProblem[] = [];
  const components = doc.components ?? [];
  const trails = doc.trails ?? [];

  // Component aliases must be unique, and the set is the referential target
  // for trail steps.
  const ids = new Set<string>();
  components.forEach((c, i) => {
    if (ids.has(c.alias)) {
      problems.push({
        path: `/components/${i}/alias`,
        message: `component ${JSON.stringify(c.alias)}: duplicate alias`,
      });
    } else {
      ids.add(c.alias);
    }
    // A grounded component that claims a `module` needs a `file` to ground the
    // frame. Externals carry no file by design.
    const module = typeof c.module === 'string' ? c.module.trim() : '';
    const file = typeof c.file === 'string' ? c.file.trim() : '';
    if (module && !file && !isUngrounded(c)) {
      problems.push({
        path: `/components/${i}/module`,
        message: `component ${JSON.stringify(c.alias)}: module ${JSON.stringify(module)} is set but file is empty — a module frame needs a file to ground it.`,
      });
    }
    if (
      file &&
      c.deprecated !== true &&
      mentionsNodeModules(file)
    ) {
      problems.push({
        path: `/components/${i}/file`,
        message: `component ${JSON.stringify(c.alias)}: file ${JSON.stringify(file)} points into node_modules — installed artifacts are not part of the repo and cannot be verified. Model the dependency as construct "external" with purl "pkg:npm/<package>" and no file, or anchor the claim to the package's real source.`,
      });
    }
    // Proposed for addition is "not built yet"; deprecated is "was built, now
    // gone". A component cannot be both.
    if (c.status === 'proposed-add' && c.deprecated === true) {
      problems.push({
        path: `/components/${i}/status`,
        message: `component ${JSON.stringify(c.alias)}: status "proposed-add" and deprecated cannot both be set — a component that is not built has no source to have been removed.`,
      });
    }
    const spanProblem = spanRangeProblem(
      c.declarationSpan,
      `/components/${i}/declarationSpan`,
      `component ${JSON.stringify(c.alias)}`,
    );
    if (spanProblem) problems.push(spanProblem);
    // A resource names itself three times over: the key, and the two parts
    // the key begins with. They must agree, or an observation joined on the
    // key would be drawn with another provider's name and links.
    const resource = c.declaration?.kind === 'external' ? c.declaration.resource : undefined;
    if (resource) {
      const prefix = `${resource.provider}:${resource.resourceType}:`;
      if (!resource.resourceKey.startsWith(prefix) || resource.resourceKey.length === prefix.length) {
        problems.push({
          path: `/components/${i}/declaration/resource/resourceKey`,
          message: `component ${JSON.stringify(c.alias)}: resourceKey ${JSON.stringify(resource.resourceKey)} must be ${JSON.stringify(`${prefix}<identifier>`)} — the key begins with the resource's own provider and resourceType.`,
        });
      }
    }
  });

  const componentByAlias = new Map(components.map((c) => [c.alias, c]));
  trails.forEach((w: SubsystemTrail, ti) => {
    (w.steps ?? []).forEach((step, si) => {
      // A built calls step claims the site is the caller frame, so it must
      // carry the enclosing site construct. A proposed step has no caller
      // frame yet. (The schema cannot tell: a step is also proposed when
      // either end is.)
      if (
        step.mechanism === 'calls' &&
        !step.site &&
        !isUnbuiltStep(step, componentByAlias)
      ) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/site`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} is a calls step with no site — add the enclosing caller declaration (symbol + span), or mark the step status "proposed-add" if the call is not built yet.`,
        });
      }
      if (!ids.has(step.from)) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/from`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} from ${JSON.stringify(step.from)} does not match any component alias`,
        });
      }
      if (!ids.has(step.to)) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/to`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} to ${JSON.stringify(step.to)} does not match any component alias`,
        });
      }
      // A file-anchored step purl names its own site: the fragment must be
      // the step file. Repo-only purls still resolve, so only the anchored
      // form is checked.
      if (typeof step.purl === 'string' && step.purl.includes('#')) {
        const fragment = step.purl.split('#').slice(1).join('#');
        if (fragment !== step.file) {
          problems.push({
            path: `/trails/${ti}/steps/${si}/purl`,
            message: `trail ${JSON.stringify(w.id)}: step ${si} purl fragment ${JSON.stringify(fragment)} does not match step file ${JSON.stringify(step.file)}`,
          });
        }
      }
      if (mentionsNodeModules(step.file)) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/file`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} file ${JSON.stringify(step.file)} points into node_modules — anchor the seam at the call site inside the repo instead.`,
        });
      }
      const spanProblem = spanRangeProblem(
        step.span,
        `/trails/${ti}/steps/${si}/span`,
        `trail ${JSON.stringify(w.id)}: step ${si}`,
      );
      if (spanProblem) problems.push(spanProblem);

      // The site construct is the enclosing frame; the seam line must live
      // inside it. The schema can enforce each range but not containment.
      const siteSpanProblem = spanRangeProblem(
        step.site?.span,
        `/trails/${ti}/steps/${si}/site/span`,
        `trail ${JSON.stringify(w.id)}: step ${si} site`,
      );
      if (siteSpanProblem) problems.push(siteSpanProblem);
      if (
        step.span &&
        step.site?.span &&
        !(
          step.site.span.startLine <= step.span.startLine &&
          step.span.endLine <= step.site.span.endLine
        )
      ) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/site/span`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} site span ${step.site.span.startLine}-${step.site.span.endLine} does not contain the seam span ${step.span.startLine}-${step.span.endLine}.`,
        });
      }

      // The target is a construct in its own file, so its span and purl
      // fragment are checked independently of the step's site file.
      const targetSpanProblem = spanRangeProblem(
        step.target?.span,
        `/trails/${ti}/steps/${si}/target/span`,
        `trail ${JSON.stringify(w.id)}: step ${si} target`,
      );
      if (targetSpanProblem) problems.push(targetSpanProblem);
      if (
        step.target &&
        typeof step.target.purl === 'string' &&
        step.target.purl.includes('#')
      ) {
        const fragment = step.target.purl.split('#').slice(1).join('#');
        if (fragment !== step.target.file) {
          problems.push({
            path: `/trails/${ti}/steps/${si}/target/purl`,
            message: `trail ${JSON.stringify(w.id)}: step ${si} target purl fragment ${JSON.stringify(fragment)} does not match target file ${JSON.stringify(step.target.file)}`,
          });
        }
      }
      if (step.target && mentionsNodeModules(step.target.file)) {
        problems.push({
          path: `/trails/${ti}/steps/${si}/target/file`,
          message: `trail ${JSON.stringify(w.id)}: step ${si} target file ${JSON.stringify(step.target.file)} points into node_modules — model the dependency as an external instead.`,
        });
      }
    });
  });

  return problems;
}
