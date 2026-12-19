/** Compare dotted versions; returns 1 if a>b, -1 if a<b, 0 if equal/unknown. */
export function compareSemver(a: string, b: string): number {
	const pa = a.replace(/^v/i, "").split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
	const pb = b.replace(/^v/i, "").split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
	const n = Math.max(pa.length, pb.length);
	for (let i = 0; i < n; i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d > 0) return 1;
		if (d < 0) return -1;
	}
	return 0;
}
