/**
 * Named types of a signature.
 *
 * A claim and a declaration are compared as **bags of named types**, not by
 * position or arity: primitives and wrappers (`Promise`, `Array`) are left
 * out, so `Promise<Session>` and `Session` name the same type.
 */

/** The signature a function or method component claims. */
export interface ClaimedSignature {
	parameters?: Array<{ name?: string; type: string }>;
	returnType?: string;
}

const PRIMITIVES = new Set([
	'string',
	'number',
	'boolean',
	'void',
	'null',
	'undefined',
	'any',
	'unknown',
	'never',
	'object',
	'symbol',
	'bigint',
	'true',
	'false',
	'this',
]);

/** Common generic wrappers — keep inner type names, drop the wrapper. */
const TYPE_WRAPPERS = new Set([
	'Promise',
	'Array',
	'ReadonlyArray',
	'Map',
	'Set',
	'WeakMap',
	'WeakSet',
	'Record',
	'Partial',
	'Required',
	'Readonly',
	'Awaited',
	'NonNullable',
	'ReturnType',
	'Parameters',
	'InstanceType',
	'Pick',
	'Omit',
	'Exclude',
	'Extract',
]);

/**
 * Pull comparable named type identifiers out of an authored / graphify type
 * string. Skips primitives, inline object types, and known wrappers.
 */
export function extractNamedTypes(typeStr: string): string[] {
	if (!typeStr || !typeStr.trim()) return [];
	let s = typeStr;
	// Drop string/template literals so their contents aren't tokens.
	s = s.replace(/`(?:\\.|[^`\\])*`/g, ' ');
	s = s.replace(/'(?:\\.|[^'\\])*'/g, ' ');
	s = s.replace(/"(?:\\.|[^"\\])*"/g, ' ');
	// Drop inline object / mapped types (non-greedy, repeated for nesting).
	for (let i = 0; i < 8; i++) {
		const next = s.replace(/\{[^{}]*\}/g, ' ');
		if (next === s) break;
		s = next;
	}
	const found = new Set<string>();
	const re = /[A-Za-z_][A-Za-z0-9_.]*/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s)) !== null) {
		const raw = m[0]!;
		const base = raw.includes('.') ? (raw.split('.').pop() ?? raw) : raw;
		if (PRIMITIVES.has(base)) continue;
		if (TYPE_WRAPPERS.has(base)) continue;
		// Skip lone lowercase keywords that aren't types we care about.
		if (base === 'typeof' || base === 'keyof' || base === 'infer' || base === 'extends') {
			continue;
		}
		found.add(base);
	}
	return [...found].sort();
}
