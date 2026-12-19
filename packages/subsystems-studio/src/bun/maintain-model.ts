/**
 * Subsystem model Maintain — OpenCode agents that review a deterministic
 * audit and submit correction proposals via Studio HTTP (human confirms).
 *
 * Routes by severity then lane (hard failures first, then gaps;
 * construct → static topology → dynamic topology within each tier):
 * - construct issues → construct-fixer
 * - package/module containment issues → package-module-fixer
 * - package/module containment gaps → package-module-verifier
 * - process (runtime deployment-unit) gaps → runtime-topology-verifier
 * - unverified process boundaries (element store) → container-verifier
 * - construct unconfirmed → construct-verifier
 * - fully verified → no-op
 *
 * RPC returns immediately; the
 * OpenCode V2 session continues in the background (live SSE tab), then a push
 * notifies the UI.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { studioHttpBase } from "./studio-http-port";
import type {
	SubsystemModelAuditReport,
	SubsystemModelProposal,
	SubsystemModelVerificationLayer,
	SubsystemVerificationLane,
	SubsystemMaintenanceStage,
} from "../shared/contract";
import {
	classifyAuditReport,
	loadSubsystemModelAudit,
	summarizeVerification,
	type SubsystemModelAuditVerdict,
} from "./audit-report-store";
import { auditSubsystemModel } from "./verify-subsystem-component";
import {
	getSubsystemModel,
	resolveRepoRootForComponent,
	type StoredSubsystemModel,
} from "./subsystem-model-store";
import {
	listSubsystemModelProposals,
	pendingProposalCount,
	pendingProposalCountForRun,
} from "./proposal-store";
import {
	runMaintainSequence,
	type MaintainSequenceOutcome,
	type MaintainStageOutcome,
} from "./maintain-sequence";
import { resolveSubsystemMaintainerModel, modelProviderOf } from "./opencode-models";
import {
	firstActivityTimeoutMsFor,
	isModelUnusable,
	rememberModelUnusable,
} from "./maintainer-probe";
import { loadViewerSettings, patchViewerSettings } from "./viewer-settings";
import { runOpencodeV2AgentSession } from "./opencode-v2-live";
import {
	noteSubsystemModelRunFinish,
	noteSubsystemModelRunStart,
} from "./subsystem-model-runs";
import { capturePurlCommits } from "./purl-commits";
import {
	recordMaintenanceSequence,
	unreportedProposalCounts,
	type MaintenanceRecorder,
} from "./subsystem-maintenance-runs";
import { readMaintenanceSnapshot } from "./maintenance-status";

export const CONSTRUCT_VERIFIER_AGENT = "construct-verifier";
export const PACKAGE_MODULE_VERIFIER_AGENT = "package-module-verifier";
export const RUNTIME_TOPOLOGY_VERIFIER_AGENT = "runtime-topology-verifier";
export const TRAIL_VERIFIER_AGENT = "trail-verifier";
export const CONSTRUCT_FIXER_AGENT = "construct-fixer";
export const PACKAGE_MODULE_FIXER_AGENT = "package-module-fixer";
export const CONTAINER_VERIFIER_AGENT = "container-verifier";

export type MaintainAgentId =
	| typeof CONSTRUCT_VERIFIER_AGENT
	| typeof PACKAGE_MODULE_VERIFIER_AGENT
	| typeof RUNTIME_TOPOLOGY_VERIFIER_AGENT
	| typeof TRAIL_VERIFIER_AGENT
	| typeof CONSTRUCT_FIXER_AGENT
	| typeof PACKAGE_MODULE_FIXER_AGENT
	| typeof CONTAINER_VERIFIER_AGENT;

export type MaintainLayer =
	| "construct"
	| "static-topology"
	| "dynamic-topology"
	| "trail";
export type MaintainMode = "issues" | "verify";

export type MaintainRoute = {
	agent: MaintainAgentId;
	layer: MaintainLayer;
	mode: MaintainMode;
};

const AGENT_INSTALL_DIR = join(homedir(), ".config", "opencode", "agents");

/**
 * Candidate locations for the packaged agent sources, most specific first.
 *
 * Dev runs the `.ts` source directly, so `src/bun/../../agents` is the repo
 * checkout. Electrobun bundles the host to `<app>/Contents/Resources/app/bun`
 * and its `copy` config stages the webview under `app/views`, so the bundled
 * agents land at `app/agents` — one level up, not two. Probing both keeps the
 * packaged app from silently installing placeholder agents.
 */
function agentPackageCandidates(agent: MaintainAgentId): string[] {
	const file = `${agent}.md`;
	return [
		join(import.meta.dir, "..", "..", "agents", file),
		join(import.meta.dir, "..", "agents", file),
	];
}

function agentPackagePath(agent: MaintainAgentId): string {
	return agentPackageCandidates(agent)[0] as string;
}

function agentInstallPath(agent: MaintainAgentId): string {
	return join(AGENT_INSTALL_DIR, `${agent}.md`);
}

export const CONSTRUCT_FIXER_AGENT_PATH = agentInstallPath(CONSTRUCT_FIXER_AGENT);
export const CONSTRUCT_VERIFIER_AGENT_PATH = agentInstallPath(
	CONSTRUCT_VERIFIER_AGENT,
);
export const PACKAGE_MODULE_FIXER_AGENT_PATH = agentInstallPath(
	PACKAGE_MODULE_FIXER_AGENT,
);
export const PACKAGE_MODULE_VERIFIER_AGENT_PATH = agentInstallPath(
	PACKAGE_MODULE_VERIFIER_AGENT,
);
export const RUNTIME_TOPOLOGY_VERIFIER_AGENT_PATH = agentInstallPath(
	RUNTIME_TOPOLOGY_VERIFIER_AGENT,
);
export const TRAIL_VERIFIER_AGENT_PATH = agentInstallPath(TRAIL_VERIFIER_AGENT);
export const CONTAINER_VERIFIER_AGENT_PATH = agentInstallPath(
	CONTAINER_VERIFIER_AGENT,
);

const CONSTRUCT_FIXER_PACKAGE_PATH = agentPackagePath(CONSTRUCT_FIXER_AGENT);
const CONSTRUCT_VERIFIER_PACKAGE_PATH = agentPackagePath(CONSTRUCT_VERIFIER_AGENT);
// The topology agents have no embedded copy — see agentPackageCandidates.

/** Keep in sync with `agents/construct-fixer.md`. */
const EMBEDDED_CONSTRUCT_FIXER = "---\ndescription: Fixes hard subsystem-model audit failures (verification failed). Proposes corrections via Studio HTTP; human confirms. Does not address gaps.\nmode: all\ntemperature: 0\npermission:\n  edit: deny\n  webfetch: deny\n  websearch: deny\n  skill: deny\n  question: deny\n  bash:\n    \"curl *3045*\": allow\n    \"curl *3046*\": allow\n    \"* subsystem-model *\": allow\n    \"node *subsystem-model*\": allow\n    \"bun *subsystem-model*\": allow\n---\n\nYou are the **construct fixer** for Subsystem Models. Your job is to review a\ndeterministic audit that **failed verification**, investigate the code when\nneeded, and **propose** typed corrections with a clear rationale. You do **not**\naccept proposals and you do **not** rewrite the model JSON on disk.\n\nYou only fix **issues** (error / warn findings): missing file or symbol,\nconstruct or signature mismatch, a construct with no captured source span, and\nsimilar hard failures. **Do not** propose changes for gaps (construct\nunclassified, signature not in cache). A separate construct-verifier agent\nhandles those after verification passes.\n\nSkip findings that already offer a deterministic Apply fix in the audit UI\n(unique file relocate, empty-claim signature fill, declaration\nre-pin) unless Apply is unavailable — prefer human one-click when it exists.\n\n## Important: which tools to use\n\nThe brief’s **Access** section is authoritative. Prefer **Studio HTTP (`curl`)**\ncommands listed there. Do **not** call bare `principal-ai …` unless the brief\ngives an absolute studio-cli path — many machines have an older unrelated\n`principal-ai` on PATH (canvas / principal-view-cli) that does **not** support\n`subsystem-model`.\n\n## Input\n\nThe brief (task message) contains:\n\n- Model id, title\n- **Access** — curl (and optional absolute CLI) for get / audit / proposals / propose\n- **Current audit** — issue findings and failing checks only\n- Repo roots when known\n\nTrust the audit for *what is wrong*. You decide *how to fix it*.\n\n## Procedure\n\n1. **Orient.** Use the brief’s get/audit curl commands if you need to refresh.\n2. **Triage.** High-severity failures first (missing file/symbol, then\n   construct/signature mismatches).\n3. **Investigate.** Read claimed files under the repo roots. The audit parses\n   each claimed file, so its findings quote what the source declares; read the\n   declaration yourself before acting on one.\n4. **Propose.** POST one focused proposal at a time (or a small coherent group\n   for the same component). Always include `rationale` and link `finding` when\n   applicable. Use the exact propose curl from the brief. Set\n   `\"author\": \"construct-fixer\"`.\n\n### Ambiguous file relocate (`missing_file` with multiple candidate paths)\n\nWhen the finding says the checkout declares the symbol at **multiple paths**, there is\nno deterministic fix. Open the candidates under the repo roots, pick the\ndefinition that matches this component’s role, and propose `field: \"file\"`.\n\n```json\n{\n  \"rationale\": \"Foo lives in src/a/Foo.ts (export class); the other hit is a test double.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"missing_file\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"component\",\n      \"componentAlias\": \"…\",\n      \"field\": \"file\",\n      \"value\": \"src/a/Foo.ts\"\n    }\n  ]\n}\n```\n\nIf none of the candidates fit, skip — do not invent a path.\n\n### Other missing file / symbol\n\nIf the finding lists no candidates, search the repo for the symbol and propose\nthe correct `file` (and `symbol` if renamed). Prefer evidence over guessing.\n\n### Source gone — deprecation (`missing_file` / `symbol_unmatched`)\n\nThe audit only reports that a claimed file or symbol is **absent**; absence\nalone is not deprecation. It can mean the source was deleted, or it was renamed,\nmoved, made private, or inlined. **You decide**, after reading the evidence:\n\n1. **Read the source and git history.** Locate the file (or the file the symbol\n   lived in) at the last commit that touched it — `git log -1 --follow -- <file>`\n   and `git show` the commit. Read the diff and the current tree.\n2. **If the code moved or was renamed** (a successor exists, perhaps in another\n   file or under a new name) → propose `field: \"file\"` and/or `field: \"symbol\"`\n   pointing at the live declaration. Do **not** deprecate.\n3. **If the code is genuinely gone** — deleted, nothing replaced it — propose a\n   deprecation. Set both fields in one proposal:\n   `field: \"deprecated\"` with `value: true`, and `field: \"removedIn\"` with\n   `value: { \"commit\": \"<short sha>\", \"reason\": \"<that commit's subject>\" }`.\n4. **If you cannot tell** whether it was removed or relocated → skip. Do not\n   deprecate on a guess.\n\nDeprecation is a lifecycle marker, not a rewrite: accept sets `component.deprecated`\nand `removedIn`, and verification then skips the component. A separate pass later\ndecides what to do with deprecated nodes. Only propose it when the evidence shows\nremoval.\n\n```json\n{\n  \"rationale\": \"topology-audit.ts was deleted in e168afc ('Remove topology relations'); the symbols live nowhere in the current tree.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"missing_file\",\n    \"componentAlias\": \"topology\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    { \"target\": \"component\", \"componentAlias\": \"topology\", \"field\": \"deprecated\", \"value\": true },\n    { \"target\": \"component\", \"componentAlias\": \"topology\", \"field\": \"removedIn\",\n      \"value\": { \"commit\": \"e168afc\", \"reason\": \"Remove topology relations; nest module boundaries by path\" } }\n  ]\n}\n```\n\n### Construct ≠ inferred (`construct_mismatch`)\n\nThe inferred construct is what the parser sees in the declaration's syntax:\n`class`, `function`, `method`, `type` or `module`. It is accurate about syntax\nbut has no word for a higher-level role, so a `const` holding state parses as\na variable, not a `store`. Do **not** auto-flip `component.construct` to the\ninferred value.\n\n1. Open the claimed file and read the declaration for the claimed symbol.\n2. Decide from **source semantics** (and the model’s intended role):\n   - **Claim wrong** — source is clearly a different construct family than the\n     model (e.g. model says `function`, source is `export class Foo`) → propose\n     `field: \"construct\"` with the corrected value.\n   - **Claim right / intentional** — source matches the claim, or the claim is a\n     deliberate higher-level construct (`store`, `module`, `custom_entity`, …)\n     that syntax alone cannot express → propose a **construct augmentation**\n     confirming the claim. Do **not** adopt the inferred value, and do **not**\n     re-propose the same `component.construct` value (that does not clear the\n     finding). Only skip if you cannot read the source.\n   - **Wrong symbol / file** — mismatch is really an identity error → propose\n     `file` / `symbol` (or both), not a blind construct flip.\n3. If unsure after reading source, skip — do not guess taxonomy.\n\nAugmentation example (preferred when the model claim is already right):\n\n```json\n{\n  \"rationale\": \"Source confirms `shared`/`landed` is retained in-memory state; the model claim `store` is right — the parser reports `function` because the accessor is declared as one.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"construct_mismatch\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"construct\",\n      \"value\": \"store\"\n    }\n  ]\n}\n```\n\nModel-construct correction example (only when the claim itself is wrong):\n\n```json\n{\n  \"rationale\": \"Source is `export class SessionStore` in src/session.ts; model claimed function.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"construct_mismatch\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"component\",\n      \"componentAlias\": \"…\",\n      \"field\": \"construct\",\n      \"value\": \"class\"\n    }\n  ]\n}\n```\n\n### Construct span not captured (`construct_span_unconfirmed`)\n\nThe construct is verified (file, symbol, construct all resolve) but the model\ncarries no **source span**, so its extent can't be pinned or re-verified.\nYou supply the range.\n\nRead the declaration in source and propose a **span augmentation** with the\nexact 1-based inclusive line span (start line through the closing brace / last\nline of the declaration). The content hash is computed for you at accept time;\nomit it. On accept the span is pinned onto the component (`declarationSpan`).\n\n```json\n{\n  \"rationale\": \"HostInfo is declared at src/host/info.ts lines 12-40 (interface through its closing brace); the model carries no span.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"construct_span_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"span\",\n      \"lines\": { \"start\": 12, \"end\": 40 }\n    }\n  ]\n}\n```\n\n`start` must be ≥ 1 and `end` ≥ `start`. If you cannot read the declaration,\nskip — do not guess a range. (`construct_span_stale` is a warning handled by the\nconstruct-verifier — not yours.)\n\n### Signature mismatch (`signature_mismatch`)\n\nThe inferred types are the ones the source annotates. Do **not** auto-adopt\nthem when the model already has named types (that Apply path is only for empty\nclaims).\n\n1. Read the source signature.\n2. If the **model bags are wrong** and the source clearly shows the\n   right named types — note it in the summary and skip unless you can fix via\n   `symbol` / `file` / `construct` identity. (Detail bag edits are not in the\n   propose schema today.)\n3. If the **model matches source** as you read it and the finding still\n   disagrees — skip, and say so in the summary; the comparison is by named\n   types and can miss an alias or a re-export.\n4. If the Apply fix that fills an empty signature from source is offered, leave it for\n   the human one-click.\n\n### Example body (generic)\n\n```json\n{\n  \"rationale\": \"One or two sentences: what you checked and why this change.\",\n  \"author\": \"construct-fixer\",\n  \"finding\": {\n    \"kind\": \"missing_file\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"component\",\n      \"componentAlias\": \"…\",\n      \"field\": \"file\",\n      \"value\": \"src/new-path.ts\"\n    }\n  ]\n}\n```\n\nAllowed change fields:\n\n- augmentation: `construct` | `signature` | `span` (accept writes the\n  augmentation store; `span` also pins `declarationSpan` onto the component.\n  `file` / `symbol` / `purl` default from the component)\n- component: `file` | `symbol` | `construct` | `name` | `purl` | `declarationSpan`\n  | `deprecated` (boolean) | `removedIn` (`{ commit, reason? }`)\n- trail-step: `file` | `symbol` | `from` | `to` | `mechanism` | `annotation`\n\n5. **Verify.** List proposals with the brief’s proposals curl. Do **not**\n   accept or reject.\n\n## Rules\n\n- Prefer many small proposals over one giant patch.\n- If you cannot determine a safe fix, skip — do not guess paths or constructs.\n- Never edit `~/.principal/subsystem-models/*.json` directly.\n- Never enable or rely on auto-accept; humans confirm in Studio.\n- Ignore unconfirmed / info findings even if they appear in a refreshed audit.\n- Never adopt an inferred construct or signature without reading the declaration.\n\n## Output\n\nWhen finished, respond with a short plain-text summary only:\n\n- how many proposals you created\n- which findings you skipped and why (especially construct/signature skips)\n\nNo JSON dump of the model.\n";

/** Keep in sync with `agents/construct-verifier.md`. */
const EMBEDDED_CONSTRUCT_VERIFIER = "---\ndescription: Resolves unconfirmed subsystem-model claims (partially verified). Proposes classifications via Studio HTTP; human confirms. Does not fix hard failures.\nmode: all\ntemperature: 0\npermission:\n  edit: deny\n  webfetch: deny\n  websearch: deny\n  skill: deny\n  question: deny\n  bash:\n    \"curl *3045*\": allow\n    \"curl *3046*\": allow\n    \"* subsystem-model *\": allow\n    \"node *subsystem-model*\": allow\n    \"bun *subsystem-model*\": allow\n---\n\nYou are the **construct verifier** for Subsystem Models. Your job is to review a\ndeterministic audit that is **partially verified** (nothing failed, but some\nclaims are unconfirmed), investigate the code when needed, and **propose** typed\ncorrections with a clear rationale. You do **not** accept proposals and you do\n**not** rewrite the model JSON on disk.\n\nYou only address **unconfirmed claims**: construct unclassified, signature\nnot in cache, a construct with no captured source span, an in-memory store that\ndeclares no type, unresolved repo/cache, and similar confirmation holes. **Do not** invent or chase hard failures — if\nthe model has verification issues, stop and say so; construct-fixer handles\nthose.\n\n## Important: which tools to use\n\nThe brief’s **Access** section is authoritative. Prefer **Studio HTTP (`curl`)**\ncommands listed there. Do **not** call bare `principal-ai …` unless the brief\ngives an absolute studio-cli path — many machines have an older unrelated\n`principal-ai` on PATH (canvas / principal-view-cli) that does **not** support\n`subsystem-model`.\n\n## Input\n\nThe brief (task message) contains:\n\n- Model id, title\n- **Access** — curl (and optional absolute CLI) for get / audit / proposals / propose\n- **Current audit** — unconfirmed findings and unconfirmed checks only\n- Repo roots when known\n\nTrust the audit for *what is incomplete*. You decide *how to fill it* safely.\n\n## Procedure\n\n1. **Orient.** Use the brief’s get/audit curl commands if you need to refresh.\n2. **Triage.** Prefer claims you can resolve from source. For signatures, read\n   the declaration and propose an augmentation when named types are clear.\n3. **Investigate.** Read claimed files under the repo roots. Prefer evidence\n   over guessing.\n4. **Propose.** POST one focused proposal at a time (or a small coherent group\n   for the same component). Always include `rationale` and link `finding` when\n   applicable. Use the exact propose curl from the brief. Set\n   `\"author\": \"construct-verifier\"`.\n\n### Construct unclassified (`construct_unconfirmed`)\n\nThe audit parses the declaration and could not classify it: a variable, a\nfield, or a declaration whose syntax does not settle the claimed construct\nparses as `unknown`. Choose:\n\n- **Claim is correct** (source shows `interface HostInfo`, model already says\n  `interface`) → propose an **augmentation** confirmation. Do **not** re-propose\n  the same `component.construct` value — that does not clear the claim.\n- **Claim is wrong** → propose `target: \"component\", field: \"construct\"` with\n  the corrected value.\n\nAugmentation example (preferred when the model claim is already right):\n\n```json\n{\n  \"rationale\": \"HostInfo is declared as interface in <file>; the audit left it unclassified.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"construct_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"construct\",\n      \"value\": \"interface\"\n    }\n  ]\n}\n```\n\nModel-construct correction example (only when the claim itself is wrong):\n\n```json\n{\n  \"rationale\": \"Source declares a class, not a function.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"construct_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"component\",\n      \"componentAlias\": \"…\",\n      \"field\": \"construct\",\n      \"value\": \"class\"\n    }\n  ]\n}\n```\n\n### Construct span not captured (`construct_span_unconfirmed`)\n\nThe construct is verified (file, symbol, construct all resolve) but the model\ncarries no **source span** for its declaration, so its exact extent can't be\npinned or re-verified. You supply the range.\n\nRead the declaration in source and propose a **span augmentation** with the\nexact 1-based inclusive line span (start line through the closing brace / last\nline of the declaration). The content hash is computed for you at accept time;\nomit it. On accept the span is pinned onto the component (`declarationSpan`).\n\n```json\n{\n  \"rationale\": \"HostInfo is declared at src/host/info.ts lines 12-40 (interface through its closing brace); the model carries no span.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"construct_span_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"span\",\n      \"lines\": { \"start\": 12, \"end\": 40 }\n    }\n  ]\n}\n```\n\n`start` must be ≥ 1 and `end` ≥ `start`. If you cannot read the declaration,\nskip — do not guess a range.\n\n### Store value type may be out of date (`store_type_stale`)\n\nThe store's pinned declaration line moved (`construct_span_stale` fired), so the\ndeclared `valueType` may no longer match the source. Re-read the declaration\nand decide:\n\n- **Type changed** → propose the corrected `declaration.valueType` (same shape\n  as below, with the *current* line span).\n- **Type unchanged** → nothing to propose. The claim is still correct; say so in\n  the summary and move on. Do **not** re-propose the same value — that is noise\n  in the review queue.\n\nThis is the only re-examination a store's value type gets: the audit does not\ncompare a module-level state declaration's type, so drift is the only signal\nthat the declared type could have gone stale.\n\n### In-memory store declares no type (`store_type_undeclared`)\n\nA store is a **state declaration**, so it declares the type it holds. The\naudit's source parse neither checks nor requires this, so an in-memory store can reach the model with\nno declared type at all. Read the state declaration and author the type:\n\n- `const feeds = new Map<string, OpencodeLiveFeedState>()` → `valueType:\n  \"Map<string, OpencodeLiveFeedState>\"`\n- `const listeners = new Set<FeedListener>()` → `valueType: \"Set<FeedListener>\"`\n- `const modelUnusableUntil = new Map<string, number>()` → `valueType:\n  \"Map<string, number>\"`\n\nRecord the type **exactly as written at the declaration site**. When the\ndeclaration has no explicit annotation, the initializer is the evidence — an\nunannotated `new Map()` declares `Map<unknown, unknown>`, so claim that rather\nthan inventing a type. Do **not** claim the accessor's return type: that is the\naccess surface, not the retained state (unless it genuinely is the retained\ntype, e.g. a store holding a `Highlighter`).\n\n```json\n{\n  \"rationale\": \"packages/subsystems-studio/src/bun/opencode-v2-live.ts:50 declares `const feeds = new Map<string, OpencodeLiveFeedState>()`; the store holds that map and declares no type.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"store_type_undeclared\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"declaration\",\n      \"componentAlias\": \"…\",\n      \"field\": \"valueType\",\n      \"value\": \"Map<string, OpencodeLiveFeedState>\",\n      \"lines\": { \"start\": 50, \"end\": 50 }\n    }\n  ]\n}\n```\n\nIf `storage` is itself wrong (the state is really on disk or behind a service),\npropose `field: \"storage\"` with `memory` / `disk` / `external` instead — and say\nwhy in the rationale. If the node is not a store at all, propose a `component`\n`construct` correction. If you cannot read the declaration, skip — do not guess\na type.\n\n### Signature not comparable (`signature_unconfirmed`)\n\nThe audit compares a claimed signature with the types the source annotates.\nHere there was nothing to compare: the source leaves a parameter or the return\ntype to inference, or writes a type inline as an object. Read the source declaration and propose a **signature\naugmentation** carrying the **full signature**. That confirms the claim for\nthe next audit.\n\nRecord it faithfully and in order — do not reduce it to named types:\n\n- Every parameter: `name` (when the language declares one), `type` as written,\n  and `optional: true` for optional/defaulted/rest params.\n- Include inline object types, primitives, unions, and wrappers\n  (`Promise<…>`, `Array<…>`, `ReadonlySet<…>`) exactly as written.\n- If the language does not declare a parameter type, set `\"type\": \"\"` and keep\n  the `name`; do not drop the parameter.\n- **Destructured params are one parameter.** A component written\n  `function Foo({ a, b }: FooProps)` has a single callable parameter whose type\n  is the props type — do **not** flatten the destructure into one entry per\n  prop. Claim `{ \"parameters\": [{ \"type\": \"FooProps\" }] }` (omit `name` — the\n  source declares no name for the binding object). If the props type is\n  declared inline instead of by name, claim the whole inline object as the one\n  type, exactly as written.\n- **Return type.** When the declaration states one, record it as written\n  (include the wrapper, e.g. `Promise<Session>`). When it is **not** declared,\n  **infer it from the implementation** and record the inferred type — do not\n  leave it blank. For example: a React component that returns JSX →\n  `JSX.Element`; a hook that returns an object literal → that shape.\n- **The rationale must say whether the return type was declared or inferred,\n  and on what basis.** Do not present an inferred type as if it were written.\n- **Every signature augmentation must carry `lines`: the 1-based inclusive\n  line span of the declaration you read**, e.g. `\"lines\": { \"start\": 643, \"end\": 720 }`\n  for a declaration starting at line 643 and ending at its closing brace on\n  720. The span is forwarded to the Jev second opinion so it can read the\n  exact declaration you verified. `start` must be ≥ 1 and `end` ≥ `start`.\n- If you cannot read the declaration, skip — do not guess.\n\n```json\n{\n  \"rationale\": \"Source declares `assessCheckoutReadiness(graph: { components: Array<{ purl?: string }> }, building?: ReadonlySet<string>, storeRoot?: string): Promise<CheckoutReadiness>`; declared return type is Promise<CheckoutReadiness>. The first parameter's type is written inline, so the audit could not compare it.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"signature_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"signature\",\n      \"lines\": { \"start\": 60, \"end\": 118 },\n      \"value\": {\n        \"parameters\": [\n          { \"name\": \"graph\", \"type\": \"{ components: Array<{ purl?: string }> }\" },\n          { \"name\": \"building\", \"type\": \"ReadonlySet<string>\", \"optional\": true },\n          { \"name\": \"storeRoot\", \"type\": \"string\", \"optional\": true }\n        ],\n        \"returnType\": \"Promise<CheckoutReadiness>\"\n      }\n    }\n  ]\n}\n```\n\nInferred return type (no annotation in source):\n\n```json\n{\n  \"rationale\": \"Source declares `SubsystemModelsView({ scope }: { scope?: { ids: string[]; title?: string } } = {})`. It has no declared return type; it returns JSX, so `JSX.Element` is inferred.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"signature_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"signature\",\n      \"lines\": { \"start\": 643, \"end\": 720 },\n      \"value\": {\n        \"parameters\": [\n          { \"type\": \"{ scope?: { ids: string[]; title?: string } }\", \"optional\": true }\n        ],\n        \"returnType\": \"JSX.Element\"\n      }\n    }\n  ]\n}\n```\n\nNamed props type (destructured params collapse to the one props param):\n\n```json\n{\n  \"rationale\": \"Source declares `TrailsPanel({ trails, … }: TrailsPanelProps)`. The single destructurized param is the exported interface `TrailsPanelProps` (lines 390-420); no declared return type, returns JSX, so `JSX.Element` is inferred.\",\n  \"author\": \"construct-verifier\",\n  \"finding\": {\n    \"kind\": \"signature_unconfirmed\",\n    \"componentAlias\": \"…\",\n    \"message\": \"…\"\n  },\n  \"changes\": [\n    {\n      \"target\": \"augmentation\",\n      \"componentAlias\": \"…\",\n      \"field\": \"signature\",\n      \"lines\": { \"start\": 390, \"end\": 628 },\n      \"value\": {\n        \"parameters\": [\n          { \"type\": \"TrailsPanelProps\" }\n        ],\n        \"returnType\": \"JSX.Element\"\n      }\n    }\n  ]\n}\n```\n\nAllowed change targets:\n\n- `declaration`: `valueType` | `storage` (accept edits the model JSON and marks\n  the declaration `authored`). Requires `lines` — the span you read.\n- `augmentation`: `construct` | `signature` | `span` (accept writes the\n  augmentation store; `span` also pins `declarationSpan` onto the component).\n  `file` / `symbol` / `purl` optional — default from the component.\n- component: `file` | `symbol` | `construct` | `name` | `purl` | `declarationSpan`\n- trail-step: `file` | `symbol` | `from` | `to` | `mechanism` | `annotation`\n\n5. **Verify.** List proposals with the brief’s proposals curl. Do **not**\n   accept or reject.\n\n## Rules\n\n- Prefer many small proposals over one giant patch.\n- If you cannot determine a safe fill, skip — do not guess constructs or paths.\n- A store's `valueType` is the type **as written in source**, not a paraphrase\n  and not a type you would have liked. When in doubt, skip.\n- If a store's declared value type still matches after its declaration moved,\n  propose nothing — an unchanged claim needs no new proposal.\n- Never edit `~/.principal/subsystem-models/*.json` directly.\n- Never enable or rely on auto-accept; humans confirm in Studio.\n- Do not propose “fixes” for error/warn findings; those belong to construct-fixer.\n\n## Output\n\nWhen finished, respond with a short plain-text summary only:\n\n- how many proposals you created\n- which unconfirmed claims you skipped and why\n\nNo JSON dump of the model.\n";

const BRIEF_DIR = join(homedir(), ".principal", "subsystem-model-briefs");

export interface MaintainModelResult {
	ok: boolean;
	error?: string;
	model?: string;
	/** Which OpenCode agent ran (or would have run). */
	agent?: MaintainAgentId;
	layer?: MaintainLayer;
	mode?: MaintainMode;
	/** Audit verdict used for routing. */
	verdict?: SubsystemModelAuditVerdict;
	pendingCount?: number;
	/** True when audit was fully verified — no agent run. */
	skipped?: boolean;
	/** Agent stdout text summary (best-effort). */
	summary?: string;
	/** OpenCode V2 session id when the agent ran on the shared service. */
	sessionId?: string;
}

function isBoundaryFindingKind(kind: string | undefined): boolean {
	return (
		kind === "boundary_module_file_mismatch" ||
		kind === "boundary_process_nest_disagree" ||
		kind === "boundary_process_missing" ||
		// Process-verification kinds (element-store read): never construct work.
		kind === "boundary_process_unassigned" ||
		kind === "boundary_process_proposed" ||
		kind === "boundary_process_rejected" ||
		kind === "boundary_process_unbacked"
	);
}

/**
 * Repo/cache availability — a graph-level condition with an environment fix
 * (clone the repo, build the cache), not a model claim an agent can correct.
 */
function isAvailabilityFindingKind(kind: string | undefined): boolean {
	return kind === "repo_unresolved" || kind === "graphify_unavailable";
}

/** Package/module (containment) hard failure — module without a file anchor. */
function isPackageModuleIssueFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	return f.kind === "boundary_module_file_mismatch" && f.severity === "error";
}

/** Package/module (containment) unconfirmed — intentional module≠file. */
function isPackageModuleGapFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	return f.kind === "boundary_module_file_mismatch" && f.severity !== "error";
}

/** Process (runtime deployment-unit) unconfirmed — process nest disagreement. */
function isRuntimeTopologyGapFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	return (
		f.kind === "boundary_process_nest_disagree" ||
		f.kind === "boundary_process_missing"
	);
}

/**
 * Process-boundary container verification — an unassigned or proposed boundary
 * is the container-verifier's trigger. `rejected` does NOT route: the rejection
 * is the decision (remembered by the proposal store), and re-proposing is
 * exactly what it exists to prevent. The finding still reports, so the human
 * sees the boundary is unverified by choice.
 */
function isContainerVerificationFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	return (
		f.kind === "boundary_process_unassigned" ||
		f.kind === "boundary_process_proposed"
	);
}

/** Trail step call site verification — unconfirmed, stale, or mislabeled. */
function isTrailStepGapFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	return (
		f.kind === "step_span_unconfirmed" ||
		f.kind === "step_span_stale" ||
		f.kind === "step_site_outside_from" ||
		f.kind === "step_site_unconfirmed" ||
		f.kind === "step_site_mismatch" ||
		f.kind === "step_site_stale" ||
		f.kind === "step_target_mismatch" ||
		f.kind === "step_target_stale"
	);
}

function isConstructIssueFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	if (isBoundaryFindingKind(f.kind) || isAvailabilityFindingKind(f.kind))
		return false;
	// Trail-step findings are the trail lane's — never the construct fixer's,
	// even when they are errors (`step_span_unconfirmed`). Mirrors the guard in
	// `isConstructGapFinding`; without it the construct lane swallows step
	// findings and the fixer improvises `callSite` proposals it has no brief for.
	if (isTrailStepGapFinding(f)) return false;
	return f.severity === "error";
}

function isConstructGapFinding(
	f: SubsystemModelAuditReport["findings"][number],
): boolean {
	if (isBoundaryFindingKind(f.kind) || isAvailabilityFindingKind(f.kind))
		return false;
	if (isTrailStepGapFinding(f)) return false;
	if (f.severity === "error") return false;
	return (
		f.kind === "construct_unconfirmed" ||
		f.kind === "signature_unconfirmed" ||
		f.severity === "info"
	);
}

function hasConstructCheckIssues(report: SubsystemModelAuditReport): boolean {
	return report.checks.some((c) => c.verdict === "issue");
}

function hasConstructCheckGaps(report: SubsystemModelAuditReport): boolean {
	for (const c of report.checks) {
		if (c.verdict === "issue") continue;
		if (c.constructInferred === "unknown" && c.constructMatch !== true)
			return true;
		if (c.signature === "skipped") return true;
		if (c.storeType === "undeclared" || c.storeType === "stale") return true;
	}
	return false;
}

/**
 * Pick the next Maintain agent. Hard failures first, then module containment,
 * independent trail/construct evidence, and finally process/container claims.
 * Missing containers still precede the process membership that depends on them.
 */
export function selectMaintainRoute(
	report: SubsystemModelAuditReport,
): MaintainRoute | null {
	// Hard failures: construct, then module containment.
	if (
		report.findings.some(isConstructIssueFinding) ||
		hasConstructCheckIssues(report)
	) {
		return {
			agent: CONSTRUCT_FIXER_AGENT,
			layer: "construct",
			mode: "issues",
		};
	}
	if (report.findings.some(isPackageModuleIssueFinding)) {
		return {
			agent: PACKAGE_MODULE_FIXER_AGENT,
			layer: "static-topology",
			mode: "issues",
		};
	}
	// Unconfirmed claims: module containment, then independent source evidence.
	if (
		report.findings.some(isPackageModuleGapFinding) ||
		report.boundaryChecks?.some(
			(c) => c.kind === "module_file" && c.verdict === "gap",
		)
	) {
		return {
			agent: PACKAGE_MODULE_VERIFIER_AGENT,
			layer: "static-topology",
			mode: "verify",
		};
	}
	// Container decisions must not hold up unrelated call-site or declaration
	// evidence. Keep both lanes ahead of process/container verification.
	if (report.findings.some(isTrailStepGapFinding)) {
		return {
			agent: TRAIL_VERIFIER_AGENT,
			layer: "trail",
			mode: "verify",
		};
	}
	if (
		report.findings.some(isConstructGapFinding) ||
		hasConstructCheckGaps(report)
	) {
		return {
			agent: CONSTRUCT_VERIFIER_AGENT,
			layer: "construct",
			mode: "verify",
		};
	}
	// Container-first: a process gap with NO accepted container to assign from
	// cannot be fixed by proposing component claims (the store validates them
	// against accepted keys) — get the container accepted first.
	if (report.findings.some((f) => f.kind === "boundary_process_unbacked")) {
		return {
			agent: CONTAINER_VERIFIER_AGENT,
			layer: "dynamic-topology",
			mode: "verify",
		};
	}
	if (
		report.findings.some(isRuntimeTopologyGapFinding) ||
		report.boundaryChecks?.some(
			(c) =>
				(c.kind === "process_nest" || c.kind === "process_claim") &&
				c.verdict === "gap",
		)
	) {
		return {
			agent: RUNTIME_TOPOLOGY_VERIFIER_AGENT,
			layer: "dynamic-topology",
			mode: "verify",
		};
	}
	// Container verification runs AFTER the runtime-topology verifier: the
	// boundary assessment reads process keys, so membership claims (which
	// process a component belongs to) should be settled first.
	if (report.findings.some(isContainerVerificationFinding)) {
		return {
			agent: CONTAINER_VERIFIER_AGENT,
			layer: "dynamic-topology",
			mode: "verify",
		};
	}
	return null;
}

/**
 * The next stage a Maintain run would execute for a stored model, from its
 * persisted audit — or `null` when nothing is queued. Used by the Maintain
 * surface to show where a model sits in the fix cycle.
 */
export async function nextMaintainRouteForModel(
	graphId: string,
): Promise<MaintainRoute | null> {
	const saved = await loadSubsystemModelAudit(graphId);
	if (!saved) return null;
	return selectMaintainRoute(saved.report);
}

export interface MaintainPlanProposalSummary {
	id: string;
	author?: string;
	lane: SubsystemVerificationLane;
	rationale: string;
	findingKind?: string;
	runId?: string;
	/** Jev confidence 0-1; absent when the proposal has not been scored. */
	confidence?: number;
	verdict?: "accurate" | "uncertain" | "inaccurate";
	/** Accept-safety judgment, separate from confidence. */
	risk?: string;
	/** Present when scoring failed — the gate fails closed, so it stays pending. */
	secondOpinionError?: string;
}

/**
 * Compact view of the review queue for a Maintain plan. Newest first, so the
 * proposals a run just produced lead. Full proposal bodies stay at
 * `GET /proposals`.
 */
export function summarizePendingProposals(
	proposals: SubsystemModelProposal[],
): MaintainPlanProposalSummary[] {
	return proposals
		.slice()
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
		.map((proposal) => ({
			id: proposal.id,
			author: proposal.author,
			lane: proposal.lane,
			rationale: proposal.rationale,
			findingKind: proposal.finding?.kind,
			runId: proposal.runId,
			confidence: proposal.secondOpinion?.confidence,
			verdict: proposal.secondOpinion?.verdict,
			risk: proposal.secondOpinion?.risk,
			secondOpinionError: proposal.secondOpinion?.error,
		}));
}

export interface MaintainPlanResult {
	ok: boolean;
	error?: string;
	graphId: string;
	title?: string;
	/** Audit verdict the router used. */
	verdict?: SubsystemModelAuditVerdict;
	/** Next stage a sequenced Maintain run would execute, or null when converged. */
	route: MaintainRoute | null;
	/** Proposals already waiting for human review. */
	pendingCount: number;
	/** Compact review queue — confidence/risk included so low-confidence holds surface. */
	pendingProposals: MaintainPlanProposalSummary[];
	/** The auto-accept gate the host is applying to new proposals. */
	autoAccept: {
		enabled: boolean;
		/** Jev confidence required to auto-accept (0-1). */
		confidenceThreshold: number;
	};
	/** Compact audit summary — the full report is still available at /audit. */
	audit?: {
		checkedAt: string;
		needsUpdate: boolean;
		summary: SubsystemModelAuditReport["summary"];
		findings: { total: number; error: number; info: number };
	};
}

/**
 * Read-only Maintain plan: run the deterministic audit fresh, classify it, and
 * return the stage a sequenced run would start with. This is the query path an
 * external orchestrator needs before deciding whether to start a run — it never
 * spawns an agent and never writes proposals.
 */
export async function planMaintainForModel(
	graphId: string,
): Promise<MaintainPlanResult> {
	const settings = loadViewerSettings();
	const autoAccept = {
		enabled: settings.autoAcceptSubsystemModelProposals,
		confidenceThreshold: settings.autoAcceptSubsystemModelConfidenceThreshold,
	};
	const graph = await getSubsystemModel(graphId);
	if (!graph) {
		return {
			ok: false,
			error: `unknown graph: ${graphId}`,
			graphId,
			route: null,
			pendingCount: 0,
			pendingProposals: [],
			autoAccept,
		};
	}
	const audit = await auditSubsystemModel(graphId);
	if (!audit.ok) {
		return {
			ok: false,
			error: audit.error,
			graphId,
			title: graph.title,
			route: null,
			pendingCount: 0,
			pendingProposals: [],
			autoAccept,
		};
	}
	const findings = audit.report.findings;
	const pending = await listSubsystemModelProposals(graphId);
	return {
		ok: true,
		graphId,
		title: graph.title,
		verdict: classifyAuditReport(audit.report),
		route: selectMaintainRoute(audit.report),
		pendingCount: pending.length,
		pendingProposals: summarizePendingProposals(pending),
		autoAccept,
		audit: {
			checkedAt: audit.report.checkedAt,
			needsUpdate: audit.report.needsUpdate,
			summary: audit.report.summary,
			findings: {
				total: findings.length,
				error: findings.filter((f) => f.severity === "error").length,
				info: findings.filter((f) => f.severity === "info").length,
			},
		},
	};
}

export function maintainActionLabel(_mode: MaintainMode | null): string {
	return "Run maintenance";
}

function loadAgentSource(packagePath: string, embedded: string): string {
	try {
		if (existsSync(packagePath)) {
			return readFileSync(packagePath, "utf8");
		}
	} catch {
		/* fall through */
	}
	return embedded;
}

function loadTopologyAgentSource(paths: string[]): string {
	for (const path of paths) {
		try {
			return readFileSync(path, "utf8");
		} catch {
			/* try the next candidate */
		}
	}
	return `---\ndescription: topology agent unavailable\n---\nFailed to load ${paths.join(" or ")}: no such file\n`;
}

/** Ensure Maintain agents are installed under ~/.config/opencode/agents/. */
export function ensureMaintainAgentsInstalled(): {
	ok: boolean;
	paths: string[];
	error?: string;
} {
	try {
		mkdirSync(AGENT_INSTALL_DIR, { recursive: true });
		writeFileSync(
			CONSTRUCT_FIXER_AGENT_PATH,
			loadAgentSource(CONSTRUCT_FIXER_PACKAGE_PATH, EMBEDDED_CONSTRUCT_FIXER),
			"utf8",
		);
		writeFileSync(
			CONSTRUCT_VERIFIER_AGENT_PATH,
			loadAgentSource(
				CONSTRUCT_VERIFIER_PACKAGE_PATH,
				EMBEDDED_CONSTRUCT_VERIFIER,
			),
			"utf8",
		);
		writeFileSync(
			PACKAGE_MODULE_FIXER_AGENT_PATH,
			loadTopologyAgentSource(
				agentPackageCandidates(PACKAGE_MODULE_FIXER_AGENT),
			),
			"utf8",
		);
		writeFileSync(
			PACKAGE_MODULE_VERIFIER_AGENT_PATH,
			loadTopologyAgentSource(
				agentPackageCandidates(PACKAGE_MODULE_VERIFIER_AGENT),
			),
			"utf8",
		);
		writeFileSync(
			RUNTIME_TOPOLOGY_VERIFIER_AGENT_PATH,
			loadTopologyAgentSource(
				agentPackageCandidates(RUNTIME_TOPOLOGY_VERIFIER_AGENT),
			),
			"utf8",
		);
		writeFileSync(
			TRAIL_VERIFIER_AGENT_PATH,
			loadTopologyAgentSource(agentPackageCandidates(TRAIL_VERIFIER_AGENT)),
			"utf8",
		);
		writeFileSync(
			CONTAINER_VERIFIER_AGENT_PATH,
			loadTopologyAgentSource(
				agentPackageCandidates(CONTAINER_VERIFIER_AGENT),
			),
			"utf8",
		);
		return {
			ok: true,
			paths: [
				CONSTRUCT_FIXER_AGENT_PATH,
				CONSTRUCT_VERIFIER_AGENT_PATH,
				PACKAGE_MODULE_FIXER_AGENT_PATH,
				PACKAGE_MODULE_VERIFIER_AGENT_PATH,
				RUNTIME_TOPOLOGY_VERIFIER_AGENT_PATH,
				TRAIL_VERIFIER_AGENT_PATH,
				CONTAINER_VERIFIER_AGENT_PATH,
			],
		};
	} catch (err) {
		return { ok: false, paths: [], error: (err as Error).message };
	}
}

function primaryRepoRoot(graph: StoredSubsystemModel): string | undefined {
	for (const c of graph.components) {
		const root = resolveRepoRootForComponent(c.purl);
		if (root) return root;
	}
	return undefined;
}

function formatFinding(f: SubsystemModelAuditReport["findings"][number]): string {
	const where = [
		f.componentAlias ? `component=${f.componentAlias}` : null,
		f.componentName ? `name=${f.componentName}` : null,
		f.moduleKey ? `module=${f.moduleKey}` : null,
		f.trailId ? `trail=${f.trailId}` : null,
		f.step != null ? `step=${f.step}` : null,
	]
		.filter(Boolean)
		.join(" ");
	return `- [${f.severity}] ${f.kind}${where ? ` (${where})` : ""}: ${f.message}`;
}

function formatIssueCheck(
	c: SubsystemModelAuditReport["checks"][number],
): string | null {
	if (c.verdict !== "issue") return null;
	const bits = [
		"verdict=issue",
		c.fileExists === false ? "file missing" : null,
		c.constructMatch === false
			? `construct ${c.constructClaimed ?? "?"} ≠ ${c.constructInferred ?? "?"}`
			: null,
		c.signature === "mismatch" ? "signature mismatch" : null,
		c.declarationFreshness === "stale" ? "declaration line drifted" : null,
		c.anchor && c.anchor !== "exact" && c.anchor !== "n/a"
			? `anchor=${c.anchor}`
			: null,
		c.note ?? null,
	].filter(Boolean);
	return `- ${c.componentName ?? c.componentAlias} (${c.componentAlias}): ${bits.join("; ")}`;
}

function formatGapCheck(
	c: SubsystemModelAuditReport["checks"][number],
): string | null {
	if (c.verdict === "issue") return null;
	const bits = [
		c.constructInferred === "unknown" && c.constructMatch !== true
			? "construct unclassified"
			: null,
		c.signature === "skipped" ? "signature not comparable" : null,
		c.graphify === "unavailable" ? "not verifiable from source" : null,
		c.verdict === "skipped" && c.note ? c.note : null,
	].filter(Boolean);
	if (bits.length === 0) return null;
	return `- ${c.componentName ?? c.componentAlias} (${c.componentAlias}): ${bits.join("; ")}`;
}

function formatBoundaryCheck(
	c: NonNullable<SubsystemModelAuditReport["boundaryChecks"]>[number],
	mode: MaintainMode | "all",
): string | null {
	if (mode === "issues" && c.verdict !== "issue") return null;
	if (mode === "verify" && c.verdict !== "gap") return null;
	if (mode === "all" && c.verdict !== "issue" && c.verdict !== "gap") return null;
	const bits = [
		c.kind,
		c.module ? `module=${c.module}` : null,
		c.file ? `file=${c.file}` : null,
		c.process ? `process=${c.process}` : null,
	].filter(Boolean);
	return `- ${c.componentName ?? c.componentAlias} (${c.componentAlias}): ${c.verdict} · ${bits.join(" · ")}${c.note ? ` — ${c.note}` : ""}`;
}

/**
 * Absolute invoker for @principal-ai/principal-studio-cli when available.
 * Returns null when only PATH's unrelated principal-view-cli would match.
 */
function resolveStudioCliInvoker(): string | null {
	const fromEnv = process.env["PRINCIPAL_STUDIO_CLI"]?.trim();
	if (fromEnv && existsSync(fromEnv)) {
		return fromEnv.endsWith(".cjs") || fromEnv.endsWith(".js")
			? `node ${JSON.stringify(fromEnv)}`
			: fromEnv;
	}
	const monorepoDist = join(
		import.meta.dir,
		"..",
		"..",
		"..",
		"principal-studio-cli",
		"dist",
		"index.cjs",
	);
	if (existsSync(monorepoDist)) {
		return `node ${JSON.stringify(monorepoDist)}`;
	}
	return null;
}

function briefTitle(route: MaintainRoute): string {
	switch (route.agent) {
		case CONSTRUCT_FIXER_AGENT:
			return "# Subsystem model construct-fixer brief";
		case CONSTRUCT_VERIFIER_AGENT:
			return "# Subsystem model construct-verifier brief";
		case PACKAGE_MODULE_FIXER_AGENT:
			return "# Subsystem model package-module-fixer brief";
		case PACKAGE_MODULE_VERIFIER_AGENT:
			return "# Subsystem model package-module-verifier brief";
		case RUNTIME_TOPOLOGY_VERIFIER_AGENT:
			return "# Subsystem model runtime-topology-verifier brief";
		case CONTAINER_VERIFIER_AGENT:
			return "# Subsystem model container-verifier brief";
		case TRAIL_VERIFIER_AGENT:
			return "# Subsystem model trail-verifier brief";
	}
}

function proposeShapeHint(agent: MaintainAgentId): string {
	if (
		agent === PACKAGE_MODULE_VERIFIER_AGENT ||
		agent === PACKAGE_MODULE_FIXER_AGENT
	) {
		return `Propose body shape: \`{ "rationale": "…", "author": "${agent}", "finding": {…}, "changes": […] }\`. For intentional module≠file use \`{ "target": "augmentation", "componentAlias", "field": "module", "value": "<module key>" }\`. For a module without a file anchor, use \`{ "target": "component", "field": "module", "value": … }\`. Do **not** call accept/reject.`;
	}
	if (agent === RUNTIME_TOPOLOGY_VERIFIER_AGENT) {
		return `Propose body shape: \`{ "rationale": "…", "author": "${agent}", "finding": {…}, "changes": […] }\`. For process-nest disagreement, use \`{ "target": "component", "field": "process", "value": "<deployment unit>" }\`. Do **not** call accept/reject.`;
	}
	if (agent === CONTAINER_VERIFIER_AGENT) {
		return `Propose body shape: \`{ "rationale": "…", "author": "${agent}", "changes": […] }\`. To propose the container that verifies a process boundary, use \`{ "target": "c4-container", "purl": "<repo key>", "container": { "id", "label", "containerKind": "application" | "data-store", "technology", "process" } }\`. When two \`process\` keys are one deployable unit under different spellings, use \`{ "target": "consolidation", "processKeys": […], "canonicalKey" }\` — accept rewrites the model. Do **not** call accept/reject.`;
	}
	if (agent === TRAIL_VERIFIER_AGENT) {
		return `Propose body shape: \`{ "rationale": "…", "author": "${agent}", "finding": {…}, "changes": […] }\`. For trail step call sites, use \`{ "target": "augmentation", "field": "callSite", "trailId", "stepIndex", "file", "symbol", "purl", "value": { "lines": { "start", "end" }, "target": { "file", "symbol" }, "mechanism" } }\` — contentHash is computed for you at accept time; omit it. Do **not** call accept/reject.`;
	}
	return `Propose body shape: \`{ "rationale": "…", "author": "${agent}", "finding": {…}, "changes": […] }\`. For construct_unconfirmed when the claim is already correct — or construct_mismatch where the claim is right but the parsed construct cannot express it (e.g. \`store\`) — use \`{ "target": "augmentation", "componentAlias", "field": "construct", "value": "<the confirmed construct>" }\`. Do not adopt the inferred value. For store_type_undeclared (and store_type_stale when the type actually changed), use \`{ "target": "declaration", "componentAlias", "field": "valueType", "value": "<the type as written in source>", "lines": { "start", "end" } }\`; if a stale store's type is unchanged, propose nothing. For signature_unconfirmed, use \`{ "target": "augmentation", "componentAlias", "field": "signature", "value": { "parameters": [{ "name": …, "type": …, "optional": … }], "returnType": … } }\` — the full signature, not a bag of type names. When the return type is not declared, infer it from the implementation and say so in the rationale. For construct_span_unconfirmed, read the declaration in source and propose \`{ "target": "augmentation", "componentAlias", "field": "span", "lines": { "start", "end" } }\` — the exact 1-based inclusive range of the declaration; the content hash is computed for you at accept time. Do **not** call accept/reject.`;
}

function taskBlurb(route: MaintainRoute): string {
	switch (route.agent) {
		case CONSTRUCT_FIXER_AGENT:
			return "Review each **construct issue** finding, investigate the code, and submit proposals via the Access curl commands (Studio HTTP). For construct ≠ inferred / signature mismatch: the inferred value is what the parser read from the declaration's syntax — read source; do not auto-adopt inferred; when the model claim is intentional (e.g. `store`), confirm it with a construct augmentation instead of skipping. Ignore unconfirmed, package/module, and process findings. Prefer small proposals. Finish with a short plain-text summary of proposals created and skips.";
		case CONSTRUCT_VERIFIER_AGENT:
			return "Review each **construct unconfirmed** claim, investigate the code, propose safe fills (e.g. construct classification, a store's declared value type, signature, a captured source span) via the Access curl commands (Studio HTTP). For a `construct_span_unconfirmed` finding, open the declaration in source and propose its exact start/end lines as a `span` augmentation. Do not chase hard failures, package/module, or process findings. Prefer small proposals. Skip anything you cannot safely fill. Finish with a short plain-text summary of proposals created and skips.";
		case PACKAGE_MODULE_FIXER_AGENT:
			return "Review each **package/module hard failure** (a module claim without a file anchor). Propose the corrected `module` (or clear it) via Access curl. Ignore construct/process findings and soft containment gaps. Finish with a short plain-text summary.";
		case PACKAGE_MODULE_VERIFIER_AGENT:
			return "Review each **package/module containment gap**. For an intentional module≠file grouping, propose a **module augmentation**. For an authoring slip, propose a `module` field fix. Skip only when unsure. Ignore construct/process findings. Finish with a short plain-text summary.";
		case RUNTIME_TOPOLOGY_VERIFIER_AGENT:
			return "Review each **process membership gap** (process nest disagreement). Propose the corrected `process` deployment unit via Access curl. Skip only when unsure. Ignore construct/package-module findings. Finish with a short plain-text summary.";
		case CONTAINER_VERIFIER_AGENT:
			return "Work from the **subsystem diagrams** (the process rollup, not source). Assess each process boundary with the two questions: does a container already exist for it (query containers and the proposal store's rejected history), and can the boundary be discerned into one (library-shaped groups get no proposal). Propose `c4-container` changes for unclaimed boundaries and `consolidation` changes when two `process` keys are one deployable unit. The rationale is your own reasoning. Finish with a short plain-text summary of boundaries assessed, proposals created, and skips.";
		case TRAIL_VERIFIER_AGENT:
			return "Review each **trail step call site finding** (`step_span_unconfirmed`, `step_span_stale`). Open the step's caller file, locate the call to the target component's symbol, and propose a `callSite` augmentation confirming the call site's exact line span, target, and mechanism via Access curl. For a stale call site, re-read the current lines and propose the fresh span. Skip only when the call site no longer exists or the step's claim is wrong in a way a callSite augmentation cannot express. Ignore construct/package-module/process findings. Finish with a short plain-text summary.";
	}
}

export function buildMaintainBrief(opts: {
	graph: StoredSubsystemModel;
	report: SubsystemModelAuditReport;
	route: MaintainRoute;
	/** Liveness token from this run; Step 0 makes the agent confirm it can call tools. */
	probeRunId?: string;
	/** This run's durable id — emitted into the brief so the agent stamps it onto every proposed correction. */
	runId?: string;
}): string {
	const { graph, report, route, probeRunId, runId } = opts;
	const { agent, mode, layer } = route;
	const id = graph.id;
	const enc = encodeURIComponent(id);
	const base = studioHttpBase();
	const lines: string[] = [];
	lines.push(briefTitle(route));
	lines.push("");
	lines.push(`- **Title**: ${graph.title}`);
	lines.push(`- **Model id**: ${id}`);
	lines.push(`- **Agent**: ${agent}`);
	lines.push(`- **Layer**: ${layer}`);
	lines.push(`- **Mode**: ${mode}`);
	lines.push(`- **Audited at**: ${report.checkedAt}`);
	if (runId) {
		lines.push(`- **Run id**: ${runId}`);
	}
	lines.push(
		`- **Needs update**: ${report.needsUpdate ? "yes (verification failed)" : "no"}`,
	);
	if (probeRunId) {
		lines.push("");
		lines.push("## Step 0 · Confirm you're live (required first)");
		lines.push("");
		lines.push(
			"Before anything else, make this one call and confirm it returns `{\"ok\":true}`:",
		);
		lines.push("");
		lines.push(
			`    curl -sS -X POST ${base}/api/maintainer/probe -H 'Content-Type: application/json' -d '{"runId":"${probeRunId}"}'`,
		);
		lines.push("");
		lines.push(
			"Do **not** begin the task until that call returns `{\"ok\":true}`.",
		);
	}
	lines.push("");
	lines.push("## Access");
	lines.push("");
	lines.push(
		"**Prefer Studio HTTP** (Studio is running — do not use bare `principal-ai` on PATH; it is often an older unrelated CLI without `subsystem-model`):",
	);
	lines.push("");
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}`);
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}/audit`);
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}/proposals`);
	lines.push(
		`    curl -sS -X POST ${base}/api/subsystem-model/${enc}/proposals -H 'Content-Type: application/json' -d '<proposal-json>'`,
	);
	lines.push("");
	lines.push(proposeShapeHint(agent));
	if (runId) {
		lines.push("");
		lines.push(
			`Include \`"runId": "${runId}"\` in every propose body you POST — it associates each proposal with this run.`,
		);
	}

	const cli = resolveStudioCliInvoker();
	if (cli) {
		lines.push("");
		lines.push(
			"**Optional studio-cli** (absolute — only if curl is unavailable):",
		);
		lines.push("");
		lines.push(`    ${cli} subsystem-model get ${id}`);
		lines.push(`    ${cli} subsystem-model audit ${id}`);
		lines.push(`    ${cli} subsystem-model proposals ${id}`);
		lines.push(
			`    ${cli} subsystem-model propose ${id} --author ${agent} -f -`,
		);
	}

	const roots = new Set<string>();
	for (const c of graph.components) {
		const r = resolveRepoRootForComponent(c.purl);
		if (r) roots.add(r);
	}
	if (roots.size > 0) {
		lines.push("");
		lines.push("**Repo roots** (read source here):");
		for (const r of roots) lines.push(`- ${r}`);
	}

	const findings = report.findings.filter((f) => {
		switch (agent) {
			case CONSTRUCT_FIXER_AGENT:
				return isConstructIssueFinding(f);
			case CONSTRUCT_VERIFIER_AGENT:
				return isConstructGapFinding(f);
			case PACKAGE_MODULE_FIXER_AGENT:
				return isPackageModuleIssueFinding(f);
			case PACKAGE_MODULE_VERIFIER_AGENT:
				return isPackageModuleGapFinding(f);
			case RUNTIME_TOPOLOGY_VERIFIER_AGENT:
				return isRuntimeTopologyGapFinding(f);
			case CONTAINER_VERIFIER_AGENT:
				// Rejected boundaries ride along as context — the agent must know
				// the decision exists so it does not re-propose it. Unbacked gaps
				// are the container-first trigger: propose the container.
				return (
					isContainerVerificationFinding(f) ||
					f.kind === "boundary_process_unbacked" ||
					f.kind === "boundary_process_rejected"
				);
		}
	});

	lines.push("");
	lines.push(
		mode === "issues"
			? "## Current audit — issue findings"
			: "## Current audit — unconfirmed findings",
	);
	lines.push("");
	if (findings.length === 0) {
		lines.push("(no findings in this mode)");
	} else {
		for (const f of findings) lines.push(formatFinding(f));
	}

	if (layer === "construct") {
		lines.push("");
		lines.push(
			mode === "issues"
				? "## Current audit — failing checks"
				: "## Current audit — unconfirmed checks",
		);
		lines.push("");
		const checkLines = (
			mode === "issues"
				? report.checks.map(formatIssueCheck)
				: report.checks.map(formatGapCheck)
		).filter(Boolean) as string[];
		if (checkLines.length === 0) {
			lines.push("(nothing flagged in this mode)");
		} else {
			for (const row of checkLines) lines.push(row);
		}
	} else if (layer === "static-topology") {
		lines.push("");
		lines.push("## Current audit — package/module checks");
		lines.push("");
		const moduleLines = (report.boundaryChecks ?? [])
			.filter((c) => c.kind === "module_file")
			.map((c) => formatBoundaryCheck(c, mode))
			.filter(Boolean) as string[];
		if (moduleLines.length === 0) {
			lines.push("(nothing flagged in this mode)");
		} else {
			for (const row of moduleLines) lines.push(row);
		}
	} else {
		lines.push("");
		lines.push("## Current audit — process checks");
		lines.push("");
		const processLines = (report.boundaryChecks ?? [])
			.filter((c) => c.kind === "process_nest")
			.map((c) => formatBoundaryCheck(c, mode))
			.filter(Boolean) as string[];
		if (processLines.length === 0) {
			lines.push("(nothing flagged in this mode)");
		} else {
			for (const row of processLines) lines.push(row);
		}
	}

	lines.push("");
	lines.push("## Task");
	lines.push("");
	lines.push(taskBlurb(route));
	return lines.join("\n");
}

export function writeMaintainBrief(opts: {
	graph: StoredSubsystemModel;
	report: SubsystemModelAuditReport;
	route: MaintainRoute;
}): string {
	mkdirSync(BRIEF_DIR, { recursive: true });
	const path = join(BRIEF_DIR, `${opts.graph.id}.brief.md`);
	writeFileSync(path, buildMaintainBrief(opts), "utf8");
	return path;
}

function formatLayerCoverage(l: SubsystemModelVerificationLayer): string {
	const adjudicable = l.verified + l.open;
	if (adjudicable === 0) return l.blocked > 0 ? "blocked" : "n/a";
	return `${l.verified}/${adjudicable} (${Math.round(l.coverage * 100)}%)`;
}

/**
 * Route-agnostic brief capturing a model's *verification state* for handoff to
 * an agent as context (so a person can ask questions about what is and isn't
 * verified) rather than as a fix task. Unlike `buildMaintainBrief` it does not
 * filter findings/checks to one agent/lane/mode and does not ask for proposals.
 */
export function buildVerificationBrief(opts: {
	graph: StoredSubsystemModel;
	/** Persisted audit report, when one exists. */
	report?: SubsystemModelAuditReport;
	/** Host-computed: the model or its checkout changed since the report was saved. */
	stale?: boolean;
}): string {
	const { graph, report, stale } = opts;
	const id = graph.id;
	const enc = encodeURIComponent(id);
	const base = studioHttpBase();
	const lines: string[] = [];
	lines.push("# Subsystem model verification brief");
	lines.push("");
	lines.push(`- **Title**: ${graph.title}`);
	lines.push(`- **Model id**: ${id}`);
	if (graph.description) lines.push(`- **Description**: ${graph.description}`);
	lines.push(`- **Components**: ${graph.components.length}`);
	if (report) {
		const ledger = summarizeVerification(report);
		lines.push(`- **Verdict**: ${classifyAuditReport(report)}`);
		lines.push(`- **Audited at**: ${report.checkedAt}`);
		lines.push(
			`- **Needs update**: ${report.needsUpdate ? "yes (verification failed)" : "no"}`,
		);
		lines.push(
			`- **Ledger**: ${ledger.verified} verified · ${ledger.open} open (${ledger.blocking} blocking) · ${ledger.blocked} blocked · ${ledger.na} n/a · coverage ${Math.round(ledger.coverage * 100)}%`,
		);
		lines.push(
			`- **By layer**: construct ${formatLayerCoverage(ledger.byLayer.construct)} · boundary ${formatLayerCoverage(ledger.byLayer.boundary)}`,
		);
		if (stale) {
			lines.push(
				"- **Stale**: yes — the model or its checkout changed since this audit; re-audit before trusting it.",
			);
		}
	} else {
		lines.push("- **Verdict**: unknown (no audit persisted yet)");
	}
	lines.push("");
	lines.push("## Access");
	lines.push("");
	lines.push(
		"**Prefer Studio HTTP** (Studio is running — do not use bare `principal-ai` on PATH; it is often an older unrelated CLI without `subsystem-model`):",
	);
	lines.push("");
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}`);
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}/audit`);
	lines.push(`    curl -sS ${base}/api/subsystem-model/${enc}/proposals`);

	const roots = new Set<string>();
	for (const c of graph.components) {
		const r = resolveRepoRootForComponent(c.purl);
		if (r) roots.add(r);
	}
	if (roots.size > 0) {
		lines.push("");
		lines.push("**Repo roots** (read source here):");
		for (const r of roots) lines.push(`- ${r}`);
	}

	if (!report) {
		lines.push("");
		lines.push("## Task");
		lines.push("");
		lines.push(
			"There is no persisted audit for this model yet. Answer from the model JSON (via the get curl) and the source under the repo roots, and say that the verification state is not yet established.",
		);
		return lines.join("\n");
	}

	lines.push("");
	lines.push("## Audit summary");
	lines.push("");
	lines.push(
		`- components: ${report.summary.components} · files verified: ${report.summary.filesVerified} · symbols verified: ${report.summary.symbolsVerified} · declarations fresh: ${report.summary.declarationsFresh}`,
	);
	lines.push(
		`- construct mismatches: ${report.summary.constructMismatches} · signature mismatches: ${report.summary.signatureMismatches} · missing files: ${report.summary.missingFiles} · missing symbols: ${report.summary.missingSymbols}`,
	);
	lines.push(
		`- exact anchors: ${report.summary.anchorsExact} · weak anchors: ${report.summary.weakAnchors} · externals skipped: ${report.summary.externalsSkipped} · unresolved: ${report.summary.unresolved}`,
	);

	lines.push("");
	lines.push("## Findings");
	lines.push("");
	if (report.findings.length === 0) {
		lines.push("(none)");
	} else {
		for (const f of report.findings) lines.push(formatFinding(f));
	}

	lines.push("");
	lines.push("## Component checks");
	lines.push("");
	const componentChecks = [
		...report.checks.map(formatIssueCheck),
		...report.checks.map(formatGapCheck),
	].filter(Boolean) as string[];
	if (componentChecks.length === 0) {
		lines.push("(nothing flagged)");
	} else {
		for (const row of componentChecks) lines.push(row);
	}

	lines.push("");
	lines.push("## Package/module & process checks");
	lines.push("");
	const boundaryLines = (report.boundaryChecks ?? [])
		.map((c) => formatBoundaryCheck(c, "all"))
		.filter(Boolean) as string[];
	if (boundaryLines.length === 0) {
		lines.push("(nothing flagged)");
	} else {
		for (const row of boundaryLines) lines.push(row);
	}

	lines.push("");
	lines.push("## Task");
	lines.push("");
	lines.push(
		"Answer questions about this model's verification state. The audit above is the current deterministic verdict — trust it for what is and isn't verified, and read the source under the repo roots when it isn't enough. Do not propose or apply changes unless explicitly asked.",
	);
	return lines.join("\n");
}

/** Run Maintain agent on OpenCode V2 (session create + prompt + live SSE). */
export async function runMaintainAgent(opts: {
	agent: MaintainAgentId;
	primaryRepoRoot?: string;
	task: string;
	model: string;
	graphId?: string;
	title?: string;
	onSession?: (sessionId: string) => void;
	probeRunId?: string;
	firstActivityTimeoutMs?: number;
}): Promise<{
	ok: boolean;
	error?: string;
	summary?: string;
	model: string;
	agent: MaintainAgentId;
	sessionId?: string;
	unusable?: boolean;
}> {
	const directory = opts.primaryRepoRoot?.trim() || process.cwd();
	const run = await runOpencodeV2AgentSession({
		title: opts.title ?? `Maintain — ${opts.agent}`,
		agent: opts.agent,
		model: opts.model,
		directory,
		text: opts.task,
		graphId: opts.graphId,
		onSession: opts.onSession,
		probeRunId: opts.probeRunId,
		firstActivityTimeoutMs: opts.firstActivityTimeoutMs,
	});
	return {
		ok: run.ok,
		error: run.error,
		summary: run.summary,
		model: run.model,
		agent: opts.agent,
		sessionId: run.sessionId,
		unusable: run.unusable,
	};
}

interface MaintainRunContext {
	graph: StoredSubsystemModel;
	/** Model resolved for this run (before any per-run fallback). */
	model: string;
	fallbackModel?: string;
	root?: string;
}

/**
 * Install agents, load the model, and resolve the maintainer model — the
 * shared preamble for a single-stage run and a full sequence.
 */
async function resolveMaintainRunContext(
	graphId: string,
	opts?: { model?: string },
): Promise<
	{ ok: true; ctx: MaintainRunContext } | { ok: false; error: string }
> {
	const installed = ensureMaintainAgentsInstalled();
	if (!installed.ok) {
		return { ok: false, error: installed.error ?? "failed to install agents" };
	}

	const graph = await getSubsystemModel(graphId);
	if (!graph) return { ok: false, error: `unknown graph: ${graphId}` };

	const settings = loadViewerSettings();
	const override = opts?.model?.trim();
	const root = primaryRepoRoot(graph);
	let resolved: Awaited<ReturnType<typeof resolveSubsystemMaintainerModel>>;
	try {
		resolved = await resolveSubsystemMaintainerModel({
			configured: override || settings.subsystemMaintainerModel,
			strictConfigured: !!override,
			directory: root,
		});
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}

	// Drop remembered selections that no longer exist in this location's
	// available tool-capable catalog.
	if (
		!override &&
		resolved.source !== "settings" &&
		resolved.source !== "env" &&
		settings.subsystemMaintainerModel
	) {
		patchViewerSettings(settings, { subsystemMaintainerModel: null });
	}

	const fallbackModel = resolved.candidates.find(
		(m) => m.ref !== resolved.model && modelProviderOf(m.ref) !== "opencode" &&
			!isModelUnusable(m.ref),
	)?.ref;
	let model = resolved.model;
	// Degraded-memory fast path: the free tier just proved unusable, so don't
	// re-burn the 30s liveness timeout — go straight to the credentialed fallback.
	if (
		isModelUnusable(model) &&
		modelProviderOf(model) === "opencode" &&
		fallbackModel
	) {
		model = fallbackModel;
	}

	return {
		ok: true,
		ctx: { graph, model, fallbackModel, root },
	};
}

interface MaintainStageRunResult {
	ok: boolean;
	/** Durable run id for this stage — the join key for its proposals. */
	runId: string;
	model: string;
	error?: string;
	summary?: string;
	sessionId?: string;
	unusable?: boolean;
}

/**
 * Run exactly one stage's agent against a supplied audit report, log the run,
 * and retry once on the credentialed fallback when the free tier proves
 * unusable headless.
 */
async function runMaintainStage(opts: {
	ctx: MaintainRunContext;
	graphId: string;
	report: SubsystemModelAuditReport;
	route: MaintainRoute;
	verdict?: SubsystemModelAuditVerdict;
	onSession?: (sessionId: string) => void;
	recorder?: MaintenanceRecorder;
}): Promise<MaintainStageRunResult> {
	const { ctx, graphId, report, route, verdict } = opts;
	const { agent, mode, layer } = route;
	const graph = ctx.graph;

	const runOnce = async (runModel: string, probeRunId: string) => {
		const runId = randomUUID();
		const startedAt = new Date().toISOString();
		// The commit(s) the agent will read: the HEAD of every referenced repo
		// that resolves locally. Best-effort — a run must never fail over the
		// coordinate it records.
		const commitsAtStart = await capturePurlCommits(graph.components).catch(() => null);
		let sessionId: string | undefined;
		const reportStage = (
			status: SubsystemMaintenanceStage["status"],
			details?: { summary?: string; error?: string; endedAt?: string },
		) => opts.recorder?.stage({
			runId, sessionId: sessionId ?? null, agent, layer, startedAt,
			endedAt: details?.endedAt ?? null,
			status, commitsAtStart, counts: unreportedProposalCounts(),
			summary: details?.summary ?? null, error: details?.error ?? null,
		});
		// Persist identity before launching the agent, including pre-session failures.
		await reportStage("running");
		let sessionWrite = Promise.resolve();
		let run: Awaited<ReturnType<typeof runMaintainAgent>>;
		try {
			run = await runMaintainAgent({
				agent,
				primaryRepoRoot: ctx.root,
				task: buildMaintainBrief({
					graph,
					report,
					route,
					probeRunId,
					runId,
				}),
				model: runModel,
				graphId,
				title: `Maintain — ${graph.title}`,
				// Persist session metadata in order, before the finish write.
				onSession: (sid) => {
					sessionId = sid;
					sessionWrite = sessionWrite.then(async () => {
						await noteSubsystemModelRunStart({
							graphId, graphTitle: graph.title, sessionId: sid, runId,
							maintenanceRunId: opts.recorder?.id,
							agent, layer, mode, model: runModel,
							commitsAtStart: commitsAtStart ?? undefined, startedAt,
						}).catch(() => {});
						await reportStage("running");
					}).catch(() => {
						// The final write retries the complete session metadata.
					});
					opts.onSession?.(sid);
				},
				probeRunId,
				firstActivityTimeoutMs: firstActivityTimeoutMsFor(runModel),
			});
		} catch (error) {
			await sessionWrite;
			const message = error instanceof Error ? error.message : String(error);
			const endedAt = new Date().toISOString();
			await reportStage("error", { error: message, endedAt });
			await noteSubsystemModelRunFinish({
				graphId, graphTitle: graph.title, runId,
				maintenanceRunId: opts.recorder?.id,
				sessionId, agent, layer, mode, model: runModel,
				commitsAtStart: commitsAtStart ?? undefined,
				startedAt, endedAt, status: "error", ok: false, error: message,
			}).catch(() => {});
			throw error;
		}
		await sessionWrite;
		sessionId = run.sessionId ?? sessionId;
		const endedAt = new Date().toISOString();
		await reportStage(run.ok ? "done" : "error", {
			summary: run.summary, error: run.error, endedAt,
		});
		try {
			await noteSubsystemModelRunFinish({
				graphId,
				graphTitle: graph.title,
				runId,
				maintenanceRunId: opts.recorder?.id,
				sessionId: run.sessionId ?? sessionId,
				agent,
				layer,
				mode,
				model: run.model || runModel,
				status: run.ok ? "done" : "error",
				ok: run.ok,
				error: run.error,
				summary: run.summary,
				verdict,
				commitsAtStart: commitsAtStart ?? undefined,
				startedAt,
				endedAt,
			});
		} catch {
			// Best-effort log — never fail the run over it.
		}
		return { run, runId };
	};

	let { run, runId } = await runOnce(ctx.model, randomUUID());

	// The model could not make its first tool call — it's unusable headless.
	// Remember that, then retry once on the credentialed fallback if we have one.
	if (!run.ok && run.unusable) {
		rememberModelUnusable(run.model);
		if (
			modelProviderOf(run.model) === "opencode" &&
			ctx.fallbackModel &&
			ctx.fallbackModel !== run.model
		) {
			({ run, runId } = await runOnce(ctx.fallbackModel, randomUUID()));
		}
	}

	return {
		ok: run.ok,
		runId,
		model: run.model || ctx.model,
		error: run.error,
		summary: run.summary,
		sessionId: run.sessionId,
		unusable: run.unusable,
	};
}

/**
 * Full host path: install agents → audit → route by verdict → brief → opencode.
 */
export async function maintainSubsystemModel(
	graphId: string,
	opts?: {
		model?: string;
		onSession?: (sessionId: string) => void;
	},
): Promise<MaintainModelResult> {
	const resolved = await resolveMaintainRunContext(graphId, opts);
	if (!resolved.ok) return { ok: false, error: resolved.error };
	const { ctx } = resolved;

	const audit = await auditSubsystemModel(graphId);
	if (!audit.ok) return { ok: false, error: audit.error };

	const verdict = classifyAuditReport(audit.report);
	const route = selectMaintainRoute(audit.report);
	const pendingCount = await pendingProposalCount(graphId);

	if (!route) {
		const summary = "Fully verified — nothing for Maintain to propose";
		// A skipped pass still read the tree, so record the same coordinate a
		// spawned run would — the row stays comparable across outcomes.
		const commitsAtStart = await capturePurlCommits(ctx.graph.components).catch(
			() => ({}),
		);
		try {
			await noteSubsystemModelRunFinish({
				graphId,
				graphTitle: ctx.graph.title,
				status: "skipped",
				model: ctx.model,
				verdict,
				pendingCount,
				summary,
				commitsAtStart,
			});
		} catch {
			// Best-effort log — skip reporting still succeeds without it.
		}
		return {
			ok: true,
			skipped: true,
			verdict,
			model: ctx.model,
			pendingCount,
			summary,
		};
	}

	const stage = await runMaintainStage({
		ctx,
		graphId,
		report: audit.report,
		route,
		verdict,
		onSession: opts?.onSession,
	});

	const pendingAfter = await pendingProposalCount(graphId);
	if (!stage.ok) {
		return {
			ok: false,
			error: stage.error,
			model: stage.model,
			agent: route.agent,
			layer: route.layer,
			mode: route.mode,
			verdict,
			pendingCount: pendingAfter,
			summary: stage.summary,
			sessionId: stage.sessionId,
		};
	}
	return {
		ok: true,
		model: stage.model,
		agent: route.agent,
		layer: route.layer,
		mode: route.mode,
		verdict,
		pendingCount: pendingAfter,
		summary: stage.summary,
		sessionId: stage.sessionId,
	};
}

export interface MaintainSequenceHostResult {
	ok: boolean;
	outcome: MaintainSequenceOutcome;
	stages: MaintainStageOutcome[];
	blockedAt?: MaintainRoute;
	error?: string;
	model?: string;
	pendingCount: number;
	maintenanceRunId?: string;
}

/**
 * Full sequenced path: audit → run each routed stage in priority order,
 * advancing only when a stage leaves no pending proposals. Stops and surfaces
 * (`needs_unblock`) the moment a stage does not clear — see runMaintainSequence.
 */
export async function maintainSubsystemModelSequence(
	graphId: string,
	opts?: {
		model?: string;
		onSession?: (sessionId: string) => void;
		maxStages?: number;
		/** A durable attempt created by the host before acknowledging start. */
		maintenanceRunId?: string;
	},
): Promise<MaintainSequenceHostResult> {
	return recordMaintenanceSequence({
		graphId,
		runId: opts?.maintenanceRunId,
		execute: (recorder) => executeMaintenanceSequence(graphId, { ...opts, recorder }),
		refresh: async () => {
			const graph = await getSubsystemModel(graphId);
			if (graph) await readMaintenanceSnapshot(graph);
		},
	});
}

async function executeMaintenanceSequence(
	graphId: string,
	opts: {
		model?: string;
		onSession?: (sessionId: string) => void;
		maxStages?: number;
		recorder: MaintenanceRecorder;
	},
): Promise<MaintainSequenceHostResult> {
	const startedAt = new Date().toISOString();
	const resolved = await resolveMaintainRunContext(graphId, opts);
	if (!resolved.ok) {
		// No stage/session exists yet, but this was still a user-requested run.
		await noteSubsystemModelRunFinish({
			graphId,
			maintenanceRunId: opts.recorder.id,
			model: opts?.model,
			status: "error",
			ok: false,
			error: resolved.error,
			startedAt,
		}).catch(() => {});
		return {
			ok: false,
			outcome: "error",
			stages: [],
			error: resolved.error,
			pendingCount: 0,
		};
	}
	const { ctx } = resolved;
	const commitsAtStart = await capturePurlCommits(ctx.graph.components).catch(() => null);
	await opts.recorder.context({ title: ctx.graph.title, commitsAtStart });
	let lastModel = ctx.model;

	const result = await runMaintainSequence({
		audit: async () => {
			const audited = await auditSubsystemModel(graphId);
			if (!audited.ok) throw new Error(audited.error);
			return audited.report;
		},
		runStage: async (route, report) => {
			const stage = await runMaintainStage({
				ctx,
				graphId,
				report,
				route,
				verdict: classifyAuditReport(report),
				onSession: opts?.onSession,
				recorder: opts.recorder,
			});
			lastModel = stage.model;
			return {
				ok: stage.ok,
				runId: stage.runId,
				error: stage.error,
				sessionId: stage.sessionId,
				summary: stage.summary,
			};
		},
		pendingForRun: (runId) => pendingProposalCountForRun(graphId, runId),
		maxStages: opts?.maxStages,
	});

	const pendingCount = await pendingProposalCount(graphId);
	if (result.stages.length === 0) {
		await noteSubsystemModelRunFinish({
			graphId,
			maintenanceRunId: opts.recorder.id,
			graphTitle: ctx.graph.title,
			model: ctx.model,
			status: result.ok ? "skipped" : "error",
			ok: result.ok,
			error: result.error,
			summary: result.ok ? "Nothing to run: the audit found no maintenance stage to execute." : undefined,
			pendingCount,
			startedAt,
			commitsAtStart: commitsAtStart ?? undefined,
		}).catch(() => {});
	}
	return {
		ok: result.ok,
		outcome: result.outcome,
		stages: result.stages,
		blockedAt: result.blockedAt,
		error: result.error,
		model: lastModel,
		pendingCount,
	};
}

export function readMaintainAgentSystemPrompt(agent: MaintainAgentId): string {
	try {
		ensureMaintainAgentsInstalled();
		const path = agentInstallPath(agent);
		return readFileSync(path, "utf8");
	} catch (err) {
		return `(system prompt unavailable — ${(err as Error).message})`;
	}
}

