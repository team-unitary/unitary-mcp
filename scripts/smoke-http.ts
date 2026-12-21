// Calls a hosted Unitary MCP endpoint the way a remote MCP client does (Streamable HTTP) and checks every tool.
//   node scripts/smoke-http.ts https://unitary.cloud/mcp
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.argv[2] ?? "https://unitary.cloud/mcp";
const client = new Client({ name: "unitary-mcp-smoke", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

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

console.log(`endpoint: ${url}`);
console.log(`server: ${client.getServerVersion()?.name} ${client.getServerVersion()?.version}`);
const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}`);
if (tools.length !== 5) failed++;

const gpus = await call("list_gpus", { limit: 3 });
if (gpus) console.log(`list_gpus: ${gpus.total} available, cheapest ${gpus.gpus[0]?.gpu} at ${gpus.gpus[0]?.ccPerHour} CC/h ($${gpus.gpus[0]?.usdPerHour})`);
if (gpus?.gpus[0]) {
  const q = await call("quote_rental", { listingId: gpus.gpus[0].listingId, minutes: 60 });
  if (q) console.log(`quote_rental: 60 min = ${q.costCc} CC ($${q.costUsd})`);
}
const bad = (await client.callTool({ name: "quote_rental", arguments: { listingId: "0x12", minutes: 60 } })) as { isError?: boolean };
console.log(`quote_rental with a bad id: ${bad.isError ? "rejected" : "NOT rejected"}`);
if (!bad.isError) failed++;
const models = await call("list_ai_models", { limit: 2 });
if (models) console.log(`list_ai_models: ${models.enabled === false ? "switched off" : `${models.total} models`}`);
const stats = await call("platform_stats");
if (stats) console.log(`platform_stats: ${JSON.stringify(stats)}`);
const net = await call("network_info");
if (net) console.log(`network_info: ${net.network.name} (chain ${net.network.chainId}), api ${net.api}`);

await client.close();
console.log(failed ? `${failed} check(s) failed` : "all checks ok");
process.exit(failed ? 1 : 0);
