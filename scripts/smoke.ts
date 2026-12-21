// Starts the real server over stdio, as an MCP client would, and calls every read-only tool against a live Unitary API.
//   node scripts/smoke.ts            (uses UNITARY_API, or production by default)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { fileURLToPath } from "node:url";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
  env: { ...process.env } as Record<string, string>,
  stderr: "inherit",
});
const client = new Client({ name: "unitary-mcp-smoke", version: "0" });
await client.connect(transport);

let failed = 0;
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  if (r.isError) {
    failed++;
    console.log(`FAIL ${name}: ${r.content[0].text}`);
    return null;
  }
  return JSON.parse(r.content[0].text);
};

const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}`);

const gpus = await call("list_gpus", { limit: 3 });
if (gpus) console.log(`list_gpus: ${gpus.total} available, cheapest ${gpus.gpus[0]?.gpu} at ${gpus.gpus[0]?.ccPerHour} CC/h ($${gpus.gpus[0]?.usdPerHour})`);
if (gpus?.gpus[0]) {
  const q = await call("quote_rental", { listingId: gpus.gpus[0].listingId, minutes: 60 });
  if (q) console.log(`quote_rental: 60 min = ${q.costCc} CC ($${q.costUsd})`);
}
const models = await call("list_ai_models", { limit: 2 });
if (models) console.log(`list_ai_models: ${models.enabled === false ? "switched off" : `${models.total} models, first ${models.models[0]?.id}`}`);
const stats = await call("platform_stats");
if (stats) console.log(`platform_stats: ${JSON.stringify(stats)}`);
const net = await call("network_info");
if (net) console.log(`network_info: ${net.network.name} (chain ${net.network.chainId}), testnet=${net.isTestnet}, ${Object.keys(net.contracts).length} contracts`);

await client.close();
console.log(failed ? `${failed} tool(s) failed` : "all tools ok");
process.exit(failed ? 1 : 0);
