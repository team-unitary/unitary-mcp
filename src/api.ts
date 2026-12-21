// A small client for Unitary's public API. Everything here needs no wallet and no key.

export const DEFAULT_API = "https://api.unitary.cloud";
/** 1 CC is always $0.01. */
export const USD_PER_CC = 0.01;

export type Listing = {
  listingId: string;
  source: "provider" | "community";
  provider: string;
  gpu: string;
  vramGb: number;
  region: string;
  nodeId: string;
  available: boolean;
  ccPerMinute: string;
  ccPerHour: string;
};

export type Quote = { cost: string; costWei: string; fromBonus: string; fromCredits: string };

export type AiModel = {
  id: string;
  owned_by: string;
  name: string;
  context_window: number;
  max_output_tokens: number;
  cc_per_million_input_tokens: number;
  cc_per_million_output_tokens: number;
};

export type Stats = { jobs: number; verifiedMinutes: number; runningJobs: number; activeCommunityNodes: number };

export type Config = {
  chainId: number;
  network: string;
  chain: { id: number; name: string; rpcUrl: string; explorer?: string; swapUrl?: string };
  contracts: Record<string, string>;
  communityEnabled: boolean;
  aiModels: boolean;
  faucet: boolean;
  llmProviders: Array<{ id: string; label: string }>;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class UnitaryApi {
  readonly base: string;
  private fetchImpl: typeof fetch;

  constructor(base: string = DEFAULT_API, fetchImpl: typeof fetch = fetch) {
    const url = base.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(url)) throw new Error(`UNITARY_API must be an http(s) URL, got "${base}"`);
    this.base = url;
    this.fetchImpl = fetchImpl;
  }

  private async req<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new ApiError(0, `Could not reach Unitary at ${this.base}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string | { message?: string } };
    if (!res.ok) {
      const msg = typeof data.error === "object" ? data.error?.message : data.error;
      throw new ApiError(res.status, msg ?? `Unitary API answered ${res.status} ${res.statusText}`);
    }
    return data as T;
  }

  listings(): Promise<Listing[]> {
    return this.req("/v1/listings");
  }
  quote(listingId: string, minutes: number, wallet?: string): Promise<Quote> {
    return this.req("/v1/quote", { listingId, minutes, ...(wallet ? { wallet } : {}) });
  }
  async aiModels(): Promise<{ models: AiModel[]; enabled: boolean }> {
    const r = await this.req<{ data: AiModel[]; status?: { enabled: boolean } }>("/v1/ai/models");
    return { models: r.data ?? [], enabled: r.status?.enabled ?? true };
  }
  stats(): Promise<Stats> {
    return this.req("/v1/stats");
  }
  config(): Promise<Config> {
    return this.req("/v1/config");
  }
}
