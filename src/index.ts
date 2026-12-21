#!/usr/bin/env node
// Entry point: runs the Unitary MCP server over stdio, which is how Claude, Cursor and other MCP clients start it.
// stdout carries the protocol, so anything meant for a person goes to stderr.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_API, UnitaryApi } from "./api.ts";
import { VERSION, createServer } from "./server.ts";

try {
  const api = new UnitaryApi(process.env.UNITARY_API || DEFAULT_API);
  await createServer(api).connect(new StdioServerTransport());
  console.error(`unitary-mcp ${VERSION} ready (read-only), API ${api.base}`);
} catch (e) {
  console.error(`unitary-mcp failed to start: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
