// The Unitary MCP server. This file holds the read-only tools: they need no wallet and spend nothing.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError, USD_PER_CC, UnitaryApi, type Listing } from "./api.ts";

export const VERSION = "0.1.0";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const usd = (cc: number) => Number((cc * USD_PER_CC).toFixed(4));
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: e instanceof ApiError || e instanceof Error ? e.message : String(e) }],
});
/** Runs a tool body and turns any failure into a tool error the model can read, not a protocol error. */
const run = async (fn: () => Promise<unknown>) => {
  try {
    return ok(await fn());
  } catch (e) {
    return fail(e);
  }
};

const gpuRow = (l: Listing) => ({
  listingId: l.listingId,
  gpu: l.gpu,
  vramGb: l.vramGb,
  source: l.source,
  provider: l.provider,
  region: l.region,
  available: l.available,
  ccPerMinute: Number(l.ccPerMinute),
  ccPerHour: Number(l.ccPerHour),
  usdPerHour: usd(Number(l.ccPerHour)),
});

export function createServer(api: UnitaryApi = new UnitaryApi()): McpServer {
  const server = new McpServer(
    { name: "unitary", version: VERSION },
    {
      instructions:
        "Unitary rents GPUs and hosts AI agents by the minute, paid in Compute Credits (CC) on Robinhood Chain. 1 CC is always $0.01. " +
        "Use list_gpus to find a machine, then quote_rental for the exact cost. These tools only read public data: they cannot spend credits or start a machine.",
    },
  );

  server.registerTool(
    "list_gpus",
    {
      title: "List GPUs for rent",
      description:
        "Lists the GPUs that can be rented on Unitary right now, cheapest first, with the price per hour in CC and in US dollars. " +
        "Each result has a listingId, which quote_rental needs. Prices are per minute of use; unused prepaid minutes are refunded.",
      inputSchema: {
        search: z.string().max(80).optional().describe('Text to find in the GPU name, for example "4090" or "H100".'),
        minVramGb: z.number().min(0).optional().describe("Only GPUs with at least this much video memory, in GB."),
        maxCcPerHour: z.number().positive().optional().describe("Only GPUs that cost at most this many CC per hour (100 CC = $1)."),
        source: z.enum(["provider", "community"]).optional().describe('"provider" for datacenter machines, "community" for machines listed by people.'),
        includeUnavailable: z.boolean().optional().describe("Also show GPUs that are out of stock right now. Default false."),
        limit: z.number().int().min(1).max(100).optional().describe("How many to return. Default 20."),
      },
      annotations: READ_ONLY,
    },
    (a) =>
      run(async () => {
        const all = await api.listings();
        const q = a.search?.trim().toLowerCase();
        const match = all
          .filter((l) => a.includeUnavailable || l.available)
          .filter((l) => !q || l.gpu.toLowerCase().includes(q))
          .filter((l) => a.minVramGb === undefined || l.vramGb >= a.minVramGb)
          .filter((l) => a.maxCcPerHour === undefined || Number(l.ccPerHour) <= a.maxCcPerHour)
          .filter((l) => !a.source || l.source === a.source)
          .sort((x, y) => Number(x.ccPerHour) - Number(y.ccPerHour));
        const shown = match.slice(0, a.limit ?? 20);
        return { total: match.length, shown: shown.length, usdPerCc: USD_PER_CC, gpus: shown.map(gpuRow) };
      }),
  );

  server.registerTool(
    "quote_rental",
    {
      title: "Quote a GPU rental",
      description:
        "Returns the exact cost of renting one GPU for a number of minutes, in CC and US dollars. This is the amount locked when the rental starts; " +
        "minutes that are not used are refunded. Pass a wallet address to see how much of it that wallet's bonus credits would cover.",
      inputSchema: {
        listingId: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "listingId is the 0x… id from list_gpus").describe("The listingId from list_gpus."),
        minutes: z.number().int().min(1).max(43_200).describe("Minutes to prepay, from 1 to 43200 (30 days)."),
        wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "wallet must be a 0x… address").optional().describe("Optional wallet address, to count its bonus credits."),
      },
      annotations: READ_ONLY,
    },
    (a) =>
      run(async () => {
        const q = await api.quote(a.listingId, a.minutes, a.wallet);
        const cost = Number(q.cost);
        return {
          listingId: a.listingId,
          minutes: a.minutes,
          costCc: cost,
          costUsd: usd(cost),
          ccPerMinute: Number((cost / a.minutes).toFixed(6)),
          ...(a.wallet ? { paidFromBonusCc: Number(q.fromBonus), paidFromCreditsCc: Number(q.fromCredits) } : {}),
        };
      }),
  );

  server.registerTool(
    "list_ai_models",
    {
      title: "List AI models",
      description:
        "Lists the AI models that can be called through Unitary with credits, with the price per million input and output tokens in CC and US dollars.",
      inputSchema: {
        search: z.string().max(80).optional().describe('Text to find in the model id, name or maker, for example "claude" or "openai".'),
        limit: z.number().int().min(1).max(200).optional().describe("How many to return. Default 50."),
      },
      annotations: READ_ONLY,
    },
    (a) =>
      run(async () => {
        const { models, enabled } = await api.aiModels();
        if (!enabled) return { enabled: false, note: "AI models are switched off on this Unitary deployment.", models: [] };
        const q = a.search?.trim().toLowerCase();
        const match = models.filter((m) => !q || `${m.id} ${m.name} ${m.owned_by}`.toLowerCase().includes(q));
        const shown = match.slice(0, a.limit ?? 50);
        return {
          total: match.length,
          shown: shown.length,
          models: shown.map((m) => ({
            id: m.id,
            name: m.name,
            maker: m.owned_by,
            contextWindow: m.context_window,
            maxOutputTokens: m.max_output_tokens,
            ccPerMillionInputTokens: m.cc_per_million_input_tokens,
            ccPerMillionOutputTokens: m.cc_per_million_output_tokens,
            usdPerMillionInputTokens: usd(m.cc_per_million_input_tokens),
            usdPerMillionOutputTokens: usd(m.cc_per_million_output_tokens),
          })),
        };
      }),
  );

  server.registerTool(
    "platform_stats",
    {
      title: "Unitary platform stats",
      description: "Public usage numbers for Unitary: total jobs, minutes of compute billed, jobs running now and community GPUs online.",
      annotations: READ_ONLY,
    },
    () => run(() => api.stats()),
  );

  server.registerTool(
    "network_info",
    {
      title: "Network and contract addresses",
      description:
        "The blockchain Unitary runs on (chain id, RPC URL, block explorer), the Unitary contract addresses, the fixed credit price, and which LLM key providers it accepts.",
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const c = await api.config();
        return {
          api: api.base,
          network: { name: c.chain.name, chainId: c.chain.id, rpcUrl: c.chain.rpcUrl, explorer: c.chain.explorer ?? null },
          isTestnet: c.faucet,
          credit: { symbol: "CC", usdPrice: USD_PER_CC, decimals: 18 },
          contracts: c.contracts,
          communityGpusEnabled: c.communityEnabled,
          aiModelsEnabled: c.aiModels,
          llmKeyProviders: c.llmProviders.map((p) => p.id),
        };
      }),
  );

  return server;
}
