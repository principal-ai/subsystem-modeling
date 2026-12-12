/**
 * Either declaration contract: a model document's own, or a graphify detail
 * (which an accepted augmentation produces). The renderers below only read
 * fields the two share.
 */
type AnyComponentDetail = GraphifyComponentDetail | SubsystemConstructDeclaration;

/**
 * Generate a TypeScript declaration string from a SubsystemComponent's
 * structured `declaration`.
 *
 * This is the "source code" that Prettier will format. The output is valid
 * TypeScript (except for `external`, which is handled separately). The string
 * is intentionally simple — no indentation, no line breaks — because Prettier
 * handles all formatting.
 */

import type {
  SubsystemComponent,
  SubsystemComponentConstruct,
  SubsystemConstructDeclaration,
} from './model';
import type { GraphifyComponentDetail } from '../graphify';

const TYPE_FAMILY_CONSTRUCTS: ReadonlySet<string> = new Set([
  'interface',
  'type_alias',
  'enum',
]);

/**
 * The declaration the panel renders: the component's own `declaration`, else an
 * accepted signature augmentation (which stands in for it with no marker
 * distinguishing the source). Use this wherever the *rendered* declaration
 * matters — e.g. extracting the symbols it references.
 */
/**
 * The declaration a component renders: its own, else one derived from an
 * accepted signature augmentation.
 *
 * Either source may be a graphify detail — an augmentation is graphify-shaped —
 * so this is a union of the two contracts rather than one. They agree on every
 * field the renderers below read (kind, parameters, returnType, the class
 * buckets, the store's valueType), and only the call-graph buckets differ.
 */
export function resolveComponentDeclaration(
  component: SubsystemComponent,
): AnyComponentDetail | undefined {
  return component.declaration ?? declarationFromAugmentation(component);
}

export function generateDeclarationString(component: SubsystemComponent): string {
  const declaration = resolveComponentDeclaration(component);
  // Type-family constructs own their rendering even when the declaration
  // payload is the shared `type` shape — the construct says which keyword is honest.
  const construct = TYPE_FAMILY_CONSTRUCTS.has(component.construct)
    ? component.construct
    : declaration?.kind ?? component.construct;
  const rawName = component.symbol || component.name || 'untitled';
  // Strip class/object prefix from dotted symbols (e.g. "SessionReader.normalize" → "normalize").
  const name = rawName.includes('.') ? rawName.split('.').pop()! : rawName;

  switch (construct) {
    case 'class':
      return generateClass(name, declaration);
    case 'function':
      return generateFunction(name, declaration);
    case 'method':
      return generateMethod(name, declaration);
    case 'interface':
    case 'type_alias':
    case 'enum':
      return generateType(name, component.construct, declaration);
    case 'store':
      return generateStore(name, declaration);
    case 'external':
      // Not valid TypeScript — caller should handle formatting. A named
      // dependency with authored key/value facts beneath it, mirroring the
      // custom_entity branch. `label` is optional; fall back to the name.
      {
        const ext = declaration?.kind === 'external' ? declaration : undefined;
        const label = ext?.label ?? name;
        const attrs = ext && Array.isArray(ext.attributes) ? ext.attributes : [];
        // The resource it names comes first: it is what the external *is*.
        const resource = (ext as { resource?: { resourceKey?: unknown } } | undefined)?.resource;
        const resourceKey =
          typeof resource?.resourceKey === 'string' ? resource.resourceKey : undefined;
        const attrLines = [
          ...(resourceKey ? [`  resource: ${resourceKey}`] : []),
          ...attrs.map((a) => `  ${a.key}: ${a.value}`),
        ].join('\n');
        return attrLines ? `external '${label}'\n${attrLines}` : `external '${label}'`;
      }
    case 'custom_entity':
      // An actor, not code — no declaration to generate. Renders as a
      // non-TypeScript block: `entity 'Name' — kind` followed by the authored
      // attributes (key: value) indented beneath. Not valid TS — callers
      // bypass Prettier.
    {
      const kindLabel = component.entityKind ? ` — ${component.entityKind}` : '';
      // `attributes` is schema-required on custom_entity, but a declaration can
      // arrive from an older record or a direct hand-edit that predates it, so
      // guard rather than trust. The store no longer backfills it.
      const attrs =
        declaration?.kind === 'custom_entity' && Array.isArray(declaration.attributes)
          ? declaration.attributes
          : [];
      const attrLines = attrs.map((a) => `  ${a.key}: ${a.value}`).join('\n');
      return attrLines
        ? `entity '${name}'${kindLabel}\n${attrLines}`
        : `entity '${name}'${kindLabel}`;
    }
    default:
      return `${construct} ${name}`;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a structured declaration from an accepted signature augmentation when
 * the component has no own `declaration`. Only function/method constructs carry
 * an augmentation signature; other constructs return undefined so their
 * generators run unchanged.
 */
function declarationFromAugmentation(
  component: SubsystemComponent,
): GraphifyComponentDetail | undefined {
  const aug = component.signatureAugmentation;
  if (!aug) return undefined;
  const parameters = aug.parameters.map((p) =>
    p.name ? { name: p.name, type: p.type } : { type: p.type },
  );
  if (component.construct === 'method') {
    const hostClass = component.symbol?.includes('.')
      ? component.symbol.split('.')[0]!
      : 'Host';
    return {
      kind: 'method',
      hostClass,
      parameters,
      returnType: aug.returnType,
    };
  }
  if (component.construct === 'function') {
    return {
      kind: 'function',
      parameters,
      returnType: aug.returnType,
      callers: [],
      callees: [],
    };
  }
  return undefined;
}

/** Format parameters, synthesising names for unnamed positionals. */
function formatParams(params: { name?: string; type: string }[]): string {
  return params
    .map((p, i) => (p.name ? `${p.name}: ${p.type}` : `arg${i}: ${p.type}`))
    .join(', ');
}

// ---------------------------------------------------------------------------
// Per-construct generators
// ---------------------------------------------------------------------------

function generateClass(name: string, declaration?: AnyComponentDetail): string {
  const cls = declaration?.kind === 'class' ? declaration : undefined;
  const parts: string[] = [`class ${name}`];

  if (cls?.extends && cls.extends.length > 0) {
    parts.push(`extends ${cls.extends.join(', ')}`);
  }
  if (cls?.implements && cls.implements.length > 0) {
    parts.push(`implements ${cls.implements.join(', ')}`);
  }

  const members: string[] = [];

  for (const m of cls?.methods ?? []) {
    const ret = m.returnType ? `: ${m.returnType}` : '';
    members.push(`  ${m.name}(${formatParams(m.parameters ?? [])})${ret};`);
  }

  for (const prop of cls?.properties ?? []) {
    const t = prop.type ? `: ${prop.type}` : '';
    members.push(`  ${prop.name}${t};`);
  }

  if (members.length > 0) {
    parts.push(`{\n${members.join('\n')}\n}`);
  } else {
    parts.push('{}');
  }

  return parts.join(' ');
}

function generateFunction(name: string, declaration?: AnyComponentDetail): string {
  const fn = declaration?.kind === 'function' ? declaration : undefined;
  const params = formatParams(fn?.parameters ?? []);
  const ret = fn?.returnType ? `: ${fn.returnType}` : '';
  return `function ${name}(${params})${ret};`;
}

function generateMethod(name: string, declaration?: AnyComponentDetail): string {
  const m = declaration?.kind === 'method' ? declaration : undefined;
  const hostClass = m?.hostClass ?? 'Host';
  const params = formatParams(m?.parameters ?? []);
  const ret = m?.returnType ? `: ${m.returnType}` : '';
  return `class ${hostClass} {\n  ${name}(${params})${ret};\n}`;
}

function generateType(
  name: string,
  construct: SubsystemComponentConstruct,
  declaration?: AnyComponentDetail,
): string {
  // The type-family constructs render their declaration keyword honestly —
  // the construct itself says interface / type (alias) / enum / variable.
  const tpe = declaration?.kind === 'type' ? declaration : undefined;
  const params = (tpe?.generics ?? [])
    .map((g) => `${g.name}${g.constraint ? ` extends ${g.constraint}` : ''}`)
    .join(', ');
  const header = params ? `${name}<${params}>` : name;

  // Verbatim RHS escape hatch — shown as-is when the shape doesn't fit one
  // of the structured buckets below. Wins over everything else.
  if (tpe?.rhs) return `type ${header} = ${tpe.rhs};`;
  if (tpe?.aliasOf) return `type ${header} = ${tpe.aliasOf};`;
  if (tpe?.signature) {
    const sigParams = formatParams(tpe.signature.parameters ?? []);
    const ret = tpe.signature.returnType ?? 'void';
    return `type ${header} = (${sigParams}) => ${ret};`;
  }
  if (tpe?.unionOf?.length) {
    return `type ${header} = ${tpe.unionOf.join(' | ')};`;
  }
  if (construct === 'enum') {
    const members = tpe?.enumMembers?.length
      ? tpe.enumMembers.map((m) => `${m.name}${m.value ? ` = ${m.value}` : ''}`).join(', ')
      : (tpe?.properties ?? []).map((p) => p.name).join(', ');
    return `enum ${header} { ${members} }`;
  }

  const props = (tpe?.properties ?? [])
    .map((p) => `  ${p.name}${p.type ? `: ${p.type}` : ''};`)
    .join('\n');

  switch (construct) {
    case 'type_alias':
      return props
        ? `type ${header} = {\n${props}\n};`
        : `type ${header} = unknown;`;
    default:
      if (props) {
        return `interface ${header} {\n${props}\n}`;
      }
      return `interface ${header} {}`;
  }
}

/**
 * A store renders as its retained state — the declaration of what it holds,
 * the way every other construct renders its signature. The node's name labels
 * the block; the access mechanism lives in separate accessor nodes.
 *
 * Order: the backing comment, then the store's own typed declaration
 * (`valueType` when declared, otherwise the named members as a body), then any
 * remaining members. A store that declares neither says so explicitly rather
 * than rendering as an empty block.
 */
function generateStore(name: string, declaration?: AnyComponentDetail): string {
  const store = declaration?.kind === 'store' ? declaration : undefined;
  const backing = store?.storage ? `\n// backing: ${store.storage}` : '';
  const members = store?.properties ?? [];
  const props = members
    .map((p) => `declare const ${p.name}${p.type ? `: ${p.type}` : ''};`)
    .join('\n');

  if (store?.valueType) {
    const named = members.length
      ? `\n${members
          .map((p) => `  ${p.name}${p.type ? `: ${p.type}` : ''};`)
          .join('\n')}`
      : '';
    return `// store: ${name} — ${store.valueType}${backing}${named}`;
  }

  if (!props) {
    return `// store: ${name} — no declared type (no valueType or state members)${backing}`;
  }
  return `// store: ${name}${backing}\n${props}`;
}
