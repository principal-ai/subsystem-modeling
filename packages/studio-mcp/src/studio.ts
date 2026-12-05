/**
 * Thin client for the HTTP surface Studio already exposes. Nothing here changes
 * Studio: it only translates MCP tool calls into the same requests the Merged
 * PRs tab and the maintenance UI make.
 */

export interface StudioModelSummary {
  id: string;
  title: string;
  description?: string;
  componentCount?: number;
  edgeCount?: number;
  updatedAt?: string;
}

export interface StudioC4SketchSummary {
  id: string;
  title: string;
  repoKeys: string[];
  author?: string;
  createdAt: string;
  updatedAt: string;
  counts?: Record<string, number>;
}

/** An authored C4 sketch. `model` is passed through to the view untouched. */
export interface StudioC4Sketch {
  id: string;
  title: string;
  repoKeys: string[];
  description?: string;
  notes?: string;
  author?: string;
  model: { nodes: unknown[]; edges: unknown[]; [key: string]: unknown };
  createdAt: string;
  updatedAt: string;
}

export interface StudioPullRequest {
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author?: string;
  mergedAt: string;
  modeled?: boolean;
  subsystemModels?: Array<{ id: string; title: string }>;
}

export interface StudioClientOptions {
  /** Defaults to STUDIO_URL, else PRINCIPAL_STUDIO_HTTP_PORT, else 3045. */
  baseUrl?: string;
  /** Merged-PR search is rate-paced by Studio; default 3 minutes. */
  timeoutMs?: number;
}

export function createStudioClient(options: StudioClientOptions = {}) {
  const port = process.env.PRINCIPAL_STUDIO_HTTP_PORT ?? "3045";
  const baseUrl = (options.baseUrl ?? process.env.STUDIO_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, "");
  const timeoutMs = options.timeoutMs ?? Number(process.env.STUDIO_TIMEOUT_MS ?? 180_000);

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: "application/json",
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...init?.headers,
      },
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `Studio ${init?.method ?? "GET"} ${path} failed (${response.status}): ${body.slice(0, 500)}`,
      );
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error(`Studio ${path} returned non-JSON: ${body.slice(0, 300)}`);
    }
  }

  return {
    baseUrl,

    listModels(): Promise<{ ok: boolean; graphs: StudioModelSummary[] }> {
      return request("/api/subsystem-model");
    },

    getModel<T = unknown>(modelId: string): Promise<T> {
      return request(`/api/subsystem-model/${encodeURIComponent(modelId)}`);
    },

    listC4Sketches(repo?: string): Promise<{ ok: boolean; sketches: StudioC4SketchSummary[] }> {
      const suffix = repo ? `?${new URLSearchParams({ repo }).toString()}` : "";
      return request(`/api/c4-sketches${suffix}`);
    },

    getC4Sketch(sketchId: string): Promise<{ ok: boolean; sketch: StudioC4Sketch }> {
      return request(`/api/c4-sketches/${encodeURIComponent(sketchId)}`);
    },

    listRepos(): Promise<{
      ok: boolean;
      owners: string[];
      repos: Array<{ owner: string; name: string; path: string; url: string }>;
    }> {
      return request("/api/merged-pull-requests/repos");
    },

    listPullRequests(params: {
      owner?: string;
      since?: string;
      author?: string;
      repo?: string;
    }): Promise<{
      ok: boolean;
      since: string;
      owners: string[];
      pullRequests: StudioPullRequest[];
      errors?: string[];
      truncatedRepos?: string[];
    }> {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value) query.set(key, value);
      }
      const suffix = query.size ? `?${query.toString()}` : "";
      return request(`/api/merged-pull-requests${suffix}`);
    },

    getPullRequest<T = unknown>(
      owner: string,
      repo: string,
      number: number,
    ): Promise<T> {
      return request(
        `/api/merged-pull-requests/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`,
      );
    },

    createProposal<T = unknown>(
      modelId: string,
      body: {
        rationale: string;
        changes: unknown[];
        author?: string;
        runId?: string;
        finding?: unknown;
      },
    ): Promise<T> {
      return request(`/api/subsystem-model/${encodeURIComponent(modelId)}/proposals`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
  };
}

export type StudioClient = ReturnType<typeof createStudioClient>;
