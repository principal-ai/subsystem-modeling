/**
 * Loads the source models a proposal draws on, for `projectProposal`. The open
 * model is passed in (the tab already has it) so it is not fetched twice.
 */

import { useEffect, useMemo, useState } from "react";
import type { StoredSubsystemModel } from "../../shared/contract";
import { electrobun } from "../rpc";
import type { ContextSourceModel } from "./proposalContext";

const toSource = (model: StoredSubsystemModel): ContextSourceModel => ({
	id: model.id,
	title: model.title,
	components: model.components,
	trails: model.trails ?? [],
});

export function useSourceModels(
	ids: readonly string[],
	open: StoredSubsystemModel | null | undefined,
): { sources: ReadonlyMap<string, ContextSourceModel>; loading: boolean } {
	const [fetched, setFetched] = useState<ReadonlyMap<string, ContextSourceModel>>(new Map());
	const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
	const key = ids.join("\u0000");

	useEffect(() => {
		let cancelled = false;
		for (const id of ids) {
			if (id === open?.id || fetched.has(id) || failed.has(id)) continue;
			void electrobun.rpc!.request
				.getSubsystemModel({ graphId: id })
				.then((res) => {
					if (cancelled) return;
					if (res.ok && res.graph) {
						const model = res.graph;
						setFetched((prev) => new Map(prev).set(id, toSource({ ...model, id })));
					} else {
						setFailed((prev) => new Set(prev).add(id));
					}
				})
				.catch(() => {
					if (!cancelled) setFailed((prev) => new Set(prev).add(id));
				});
		}
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, open?.id]);

	const sources = useMemo(() => {
		const map = new Map(fetched);
		if (open) map.set(open.id, toSource(open));
		return map as ReadonlyMap<string, ContextSourceModel>;
	}, [fetched, open]);

	// Failed ids are given up on: the projection reports them as unresolved.
	const loading = ids.some((id) => id !== open?.id && !fetched.has(id) && !failed.has(id));
	return { sources, loading };
}
