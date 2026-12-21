// Drives the server the way a real MCP client does, over an in-memory transport, against a fake Unitary API.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { UnitaryApi } from "../src/api.ts";
import { createServer } from "../src/server.ts";

const ID_A = "0x" + "a".repeat(64);
const ID_B = "0x" + "b".repeat(64);
const ID_C = "0x" + "c".repeat(64);

const LISTINGS = [
  { listingId: ID_A, source: "provider", provider: "runpod", gpu: "H100 SXM 80GB", vramGb: 80, region: "global", nodeId: "0", available: true, ccPerMinute: "5", ccPerHour: "300" },
  { listingId: ID_B, source: "community", provider: "community", gpu: "RTX 4090 24GB", vramGb: 24, region: "eu", nodeId: "7", available: true, ccPerMinute: "0.666666", ccPerHour: "40" },
  { listingId: ID_C, source: "provider", provider: "shadeform", gpu: "A100 80GB", vramGb: 80, region: "us", nodeId: "0", available: false, ccPerMinute: "2.8", ccPerHour: "168" },
];

type Call = { path: string; body?: unknown };

function fakeApi(over: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const routes: Record<string, (body?: Record<string, unknown>) => Response> = {
    "/v1/listings": () => json(LISTINGS),
    "/v1/quote": (b) => json({ cost: String(5 * Number(b!.minutes)), costWei: "0", fromBonus: b!.wallet ? "100" : "0", fromCredits: String(5 * Number(b!.minutes) - (b!.wallet ? 100 : 0)) }),
    "/v1/ai/models": () =>
      json({ object: "list", data: [
        { id: "anthropic/claude-x", owned_by: "anthropic", name: "Claude X", context_window: 200000, max_output_tokens: 64000, cc_per_million_input_tokens: 360, cc_per_million_output_tokens: 1800 },
        { id: "openai/gpt-y", owned_by: "openai", name: "GPT Y", context_window: 400000, max_output_tokens: 128000, cc_per_million_input_tokens: 960, cc_per_million_output_tokens: 4800 },
      ] }),
    "/v1/stats": () => json({ jobs: 12, verifiedMinutes: 3400, runningJobs: 2, activeCommunityNodes: 1 }),
    "/v1/config": () =>
      json({ chainId: 4663, network: "robinhoodMainnet", chain: { id: 4663, name: "Robinhood Chain", rpcUrl: "https://rpc.example", explorer: "https://explorer.example" }, contracts: { ComputeCredit: "0x1" }, communityEnabled: true, aiModels: true, faucet: false, llmProviders: [{ id: "openai", label: "OpenAI" }] }),
    ...over,
  };
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    return (routes[path] ?? (() => json({ error: "not found" }, 404)))(body);
  }) as typeof fetch;
  return { api: new UnitaryApi("https://api.test", fetchImpl), calls };
}

async function connect(over?: Record<string, () => Response>) {
  const { api, calls } = fakeApi(over);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([createServer(api).connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
    return { isError: !!r.isError, text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  return { client, call, calls };
}

test("lists the five read-only tools, all marked read-only", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["list_ai_models", "list_gpus", "network_info", "platform_stats", "quote_rental"]);
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.ok(t.description && t.description.length > 30, t.name);
  }
});

test("list_gpus hides out-of-stock GPUs and sorts cheapest first, with dollar prices", async () => {
  const { call } = await connect();
  const r = await call("list_gpus");
  assert.equal(r.data.total, 2);
  assert.deepEqual(r.data.gpus.map((g: { gpu: string }) => g.gpu), ["RTX 4090 24GB", "H100 SXM 80GB"]);
  assert.equal(r.data.gpus[0].ccPerHour, 40);
  assert.equal(r.data.gpus[0].usdPerHour, 0.4);
  assert.equal(r.data.gpus[1].usdPerHour, 3);
});

test("list_gpus filters by search, VRAM, price, source and stock", async () => {
  const { call } = await connect();
  assert.deepEqual((await call("list_gpus", { search: "h100" })).data.gpus.map((g: { listingId: string }) => g.listingId), [ID_A]);
  assert.equal((await call("list_gpus", { minVramGb: 48 })).data.total, 1);
  assert.equal((await call("list_gpus", { minVramGb: 48, includeUnavailable: true })).data.total, 2);
  assert.deepEqual((await call("list_gpus", { maxCcPerHour: 100 })).data.gpus.map((g: { listingId: string }) => g.listingId), [ID_B]);
  assert.equal((await call("list_gpus", { source: "community" })).data.gpus[0].provider, "community");
  const limited = (await call("list_gpus", { includeUnavailable: true, limit: 1 })).data;
  assert.equal(limited.total, 3);
  assert.equal(limited.shown, 1);
  assert.equal((await call("list_gpus", { search: "nothing-like-this" })).data.total, 0);
});

test("quote_rental returns the cost in CC and dollars and passes the wallet through", async () => {
  const { call, calls } = await connect();
  const r = await call("quote_rental", { listingId: ID_A, minutes: 60 });
  assert.deepEqual(r.data, { listingId: ID_A, minutes: 60, costCc: 300, costUsd: 3, ccPerMinute: 5 });
  assert.deepEqual(calls.at(-1), { path: "/v1/quote", body: { listingId: ID_A, minutes: 60 } });

  const wallet = "0x" + "1".repeat(40);
  const w = await call("quote_rental", { listingId: ID_A, minutes: 60, wallet });
  assert.equal(w.data.paidFromBonusCc, 100);
  assert.equal(w.data.paidFromCreditsCc, 200);
  assert.deepEqual(calls.at(-1)!.body, { listingId: ID_A, minutes: 60, wallet });
});

test("quote_rental rejects a bad listing id or minutes before calling the API", async () => {
  const { call, calls } = await connect();
  for (const args of [{ listingId: "0x123", minutes: 60 }, { listingId: ID_A, minutes: 0 }, { listingId: ID_A, minutes: 1.5 }, { listingId: ID_A, minutes: 60, wallet: "me" }]) {
    assert.equal((await call("quote_rental", args)).isError, true, JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
});

test("an API error comes back as a readable tool error", async () => {
  const { call } = await connect({ "/v1/quote": () => new Response(JSON.stringify({ error: "listing not active" }), { status: 404 }) });
  const r = await call("quote_rental", { listingId: ID_A, minutes: 60 });
  assert.equal(r.isError, true);
  assert.equal(r.text, "listing not active");
});

test("a network failure comes back as a tool error that names the API", async () => {
  const api = new UnitaryApi("https://api.test", (async () => { throw new Error("getaddrinfo ENOTFOUND"); }) as unknown as typeof fetch);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([createServer(api).connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "platform_stats", arguments: {} })) as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Could not reach Unitary at https:\/\/api\.test/);
});

test("list_ai_models searches and adds dollar prices; says when models are off", async () => {
  const { call } = await connect();
  const r = await call("list_ai_models", { search: "claude" });
  assert.equal(r.data.total, 1);
  assert.equal(r.data.models[0].id, "anthropic/claude-x");
  assert.equal(r.data.models[0].usdPerMillionInputTokens, 3.6);
  assert.equal(r.data.models[0].usdPerMillionOutputTokens, 18);
  assert.equal((await call("list_ai_models")).data.total, 2);

  const off = await connect({ "/v1/ai/models": () => new Response(JSON.stringify({ object: "list", status: { enabled: false }, data: [] })) });
  assert.equal((await off.call("list_ai_models")).data.enabled, false);
});

test("platform_stats and network_info return the public facts", async () => {
  const { call } = await connect();
  assert.deepEqual((await call("platform_stats")).data, { jobs: 12, verifiedMinutes: 3400, runningJobs: 2, activeCommunityNodes: 1 });
  const n = (await call("network_info")).data;
  assert.equal(n.network.chainId, 4663);
  assert.equal(n.isTestnet, false);
  assert.equal(n.credit.usdPrice, 0.01);
  assert.deepEqual(n.llmKeyProviders, ["openai"]);
  assert.equal(n.api, "https://api.test");
});

test("the API URL must be http(s), and a trailing slash is dropped", () => {
  assert.throws(() => new UnitaryApi("api.unitary.cloud"), /http\(s\) URL/);
  assert.equal(new UnitaryApi("https://api.test/").base, "https://api.test");
});
