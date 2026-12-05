import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { StudioClient, StudioPullRequest } from "./studio";

/** Tools are read-only except create_proposal, which only writes a pending proposal. */
export function registerTools(server: McpServer, studio: StudioClient): void {
  const text = (payload: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  });

  server.registerTool(
    "list_models",
    {
      title: "List subsystem models",
      description:
        "List subsystem models in Studio. Returns id, title, description, component counts and update time. Use get_model to read the full scaffolding.",
      inputSchema: z.object({
        query: z.string().optional().describe("Case-insensitive title filter."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const result = await studio.listModels();
      let models = result.graphs ?? [];
      if (query) {
        const needle = query.toLowerCase();
        models = models.filter((model) => model.title.toLowerCase().includes(needle));
      }
      return text({ ok: result.ok, total: models.length, models: models.slice(0, limit) });
    },
  );

  server.registerTool(
    "get_model",
    {
      title: "Get subsystem model",
      description:
        "Read a complete subsystem model: components, trails, constructs, declarations and any associated pull requests. This is the scaffolding to contextualize a PR against.",
      inputSchema: z.object({
        modelId: z.string().min(1).describe("Studio model id (sg-...)."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ modelId }) => text(await studio.getModel(modelId)),
  );

  server.registerTool(
    "list_c4_sketches",
    {
      title: "List C4 sketches",
      description:
        "List authored C4 sketches in Studio. Returns id, title, repo keys and node/edge counts. Use get_c4_sketch to read or show one.",
      inputSchema: z.object({
        repo: z
          .string()
          .optional()
          .describe("Repo key to filter by, e.g. pkg:github/owner/name."),
        query: z.string().optional().describe("Case-insensitive title filter."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ repo, query, limit }) => {
      const result = await studio.listC4Sketches(repo);
      let sketches = result.sketches ?? [];
      if (query) {
        const needle = query.toLowerCase();
        sketches = sketches.filter((sketch) => sketch.title.toLowerCase().includes(needle));
      }
      return text({ ok: result.ok, total: sketches.length, sketches: sketches.slice(0, limit) });
    },
  );

  server.registerTool(
    "list_repo_owners",
    {
      title: "List repository owners",
      description:
        "List GitHub owners and repos that Studio can see. These are the locally registered checkouts that merged-PR reads are limited to.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text(await studio.listRepos()),
  );

  server.registerTool(
    "list_merged_prs",
    {
      title: "List merged pull requests",
      description:
        "List recently merged PRs with their subsystem-model associations. Studio reads GitHub Search and is rate-paced, so this can take a minute. Narrow by owner, repo, author and since (YYYY-MM-DD).",
      inputSchema: z.object({
        owner: z.string().optional().describe("GitHub owner. Omit to scan all registered owners."),
        repo: z.string().optional(),
        author: z.string().optional(),
        since: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Earliest merge date. Defaults to the last 7 days."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ owner, repo, author, since, limit }) => {
      const sinceValue = since ?? new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
      const result = await studio.listPullRequests({ owner, repo, author, since: sinceValue });
      const pullRequests = (result.pullRequests ?? []).slice(0, limit).map((pr: StudioPullRequest) => ({
        owner: pr.owner,
        repo: pr.repo,
        number: pr.number,
        title: pr.title,
        url: pr.url,
        author: pr.author,
        mergedAt: pr.mergedAt,
        modeled: pr.modeled,
        subsystemModels: pr.subsystemModels,
      }));
      return text({
        ok: result.ok,
        since: result.since,
        owners: result.owners,
        total: result.pullRequests?.length ?? 0,
        errors: result.errors,
        truncatedRepos: result.truncatedRepos,
        pullRequests,
      });
    },
  );

  server.registerTool(
    "get_pr_detail",
    {
      title: "Get merged PR detail",
      description:
        "Read one merged PR: title, merge time, changed files with additions/deletions, and the subsystem models already associated with it. Changed-file lists are capped at 100 entries.",
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        number: z.number().int().positive(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ owner, repo, number }) => {
      const detail = (await studio.getPullRequest(owner, repo, number)) as Record<string, unknown>;
      const changes = Array.isArray(detail.changes) ? detail.changes : [];
      const files = Array.isArray(detail.files) ? detail.files : [];
      return text({
        ...detail,
        files: files.slice(0, 200),
        changes: changes.slice(0, 100),
        truncated: detail.truncated === true || changes.length > 100 || files.length > 200,
        totalChanges: changes.length,
      });
    },
  );

  server.registerTool(
    "create_proposal",
    {
      title: "Create a subsystem-model proposal",
      description:
        "Propose typed changes to a subsystem model with a rationale. The proposal lands as PENDING in Studio; a human accepts or rejects it. Never edits the accepted model directly. Prefer several small proposals over one large patch.",
      inputSchema: z.object({
        modelId: z.string().min(1).describe("Studio model id (sg-...)."),
        rationale: z
          .string()
          .min(1)
          .describe("What evidence was checked and why each change is safe."),
        changes: z
          .array(
            z
              .object({
                target: z.enum(["component", "trail-step", "augmentation", "declaration"]),
                componentAlias: z.string().min(1),
                field: z.string().min(1).describe("e.g. file, symbol, construct, valueType, span"),
                value: z.unknown(),
                lines: z
                  .object({ start: z.number().int(), end: z.number().int() })
                  .optional(),
              })
              .passthrough(),
          )
          .min(1),
        author: z.string().optional(),
        runId: z.string().optional(),
        finding: z.unknown().optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ modelId, rationale, changes, author, runId, finding }) =>
      text(
        await studio.createProposal(modelId, {
          rationale,
          changes,
          author: author ?? "openbot-contextualizer",
          ...(runId ? { runId } : {}),
          ...(finding ? { finding } : {}),
        }),
      ),
  );

  server.registerPrompt(
    "contextualize-pr",
    {
      title: "Contextualize a merged PR against a subsystem model",
      description:
        "Workflow for reading a merged PR, comparing it to the model scaffolding, and proposing typed changes.",
      argsSchema: z.object({
        owner: z.string(),
        repo: z.string(),
        number: z.coerce.number().int().positive(),
        modelId: z.string(),
      }),
    },
    ({ owner, repo, number, modelId }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Contextualize merged PR ${owner}/${repo}#${number} against subsystem model ${modelId}.`,
              "1. Use get_pr_detail for the PR, including changed files and existing model associations.",
              "2. Use get_model for the full scaffolding.",
              "3. Only propose changes you can support from the PR and the source. Prefer several small proposals with a clear rationale.",
              "4. Use create_proposal for each change. Never claim the model was updated: proposals stay pending until a human accepts them in Studio.",
              "If the evidence is insufficient, say so and propose nothing.",
            ].join("\n"),
          },
        },
      ],
    }),
  );
}
