/**
 * How a claimed construct is compared with the one a declaration's syntax
 * gives, and how an accepted augmentation confirms a claim syntax cannot.
 */


/** The construct a declaration's syntax gives. */
export type InferredGraphifyConstruct =
	| 'class'
	| 'function'
	| 'method'
	| 'type'
	| 'module'
	| 'unknown';

const TYPE_FAMILY: ReadonlySet<string> = new Set(['interface', 'type_alias', 'enum']);

/** Strict claimed-vs-inferred check, with type-family compatibility. */
export function constructsMatch(
	claimed: string | undefined,
	inferred: InferredGraphifyConstruct,
): boolean {
	if (!claimed || claimed === 'external') return true;
	if (TYPE_FAMILY.has(claimed)) return inferred === 'type';
	return claimed === inferred;
}

export interface ConstructCheckOutcome {
	/** true = confirmed, false = known mismatch, null = unconfirmed (needs agent). */
	match: boolean | null;
	/** Confirming construct from an accepted augmentation, when that is what confirmed it. */
	augmentedBy?: string;
}

/**
 * Resolve a claimed construct against the inferred one, allowing an accepted,
 * agent-confirmed augmentation to confirm the claim when the inferred construct
 * is `unknown` or disagrees.
 *
 * The inferred construct is syntax (`class | function | method | type | module |
 * unknown`). It has no `store` or `custom_entity`, so when a reading of the
 * source confirms the model's claim, that confirmation wins.
 */
export function resolveConstructMatch(
	claimed: string | undefined,
	inferred: InferredGraphifyConstruct,
	augmentedConstruct?: string | null,
): ConstructCheckOutcome {
	const aug = augmentedConstruct?.trim();
	if (!claimed || claimed === 'external') return { match: true };
	const augConfirms = !!aug && aug === claimed;
	if (inferred === 'unknown') {
		return augConfirms ? { match: true, augmentedBy: aug } : { match: null };
	}
	if (constructsMatch(claimed, inferred)) return { match: true };
	return augConfirms ? { match: true, augmentedBy: aug } : { match: false };
}
