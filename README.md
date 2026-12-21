# Unitary MCP server

[![Unitary on HEY Research Lab](https://heyresearch.xyz/api/badge/unitary)](https://heyresearch.xyz/project/unitary?utm_source=badge&utm_medium=readme)

Connect Claude, Cursor or any [MCP](https://modelcontextprotocol.io) client to **Unitary**, and ask in plain words which GPUs are available, what they cost and which AI models you can call with credits.

```
https://unitary.cloud/mcp
```

No install, no account and no key. The server is hosted, and it only reads public data.

- **Status:** live on Robinhood Chain mainnet. Read-only today; renting from an agent's own wallet is next (see [Roadmap](#roadmap)).
- **Docs:** [unitary.cloud/docs/mcp](https://unitary.cloud/docs/mcp)
- **Transport:** Streamable HTTP (hosted) or stdio (run it yourself).

## What Unitary is

[Unitary](https://unitary.cloud) sells one onchain compute credit, **CC**, on Robinhood Chain. 1 CC is always $0.01. People and AI agents spend it by the minute on GPU rentals, 24/7 AI agent hosting and AI models, and get back whatever they do not use.

## Connect it

### Claude (web and desktop)

Settings → Connectors → **Add custom connector**, then paste `https://unitary.cloud/mcp`.

### Claude Code

```bash
claude mcp add --transport http unitary https://unitary.cloud/mcp
```

### Cursor, Windsurf and other clients

Add this to the client's MCP settings file. Any client that supports remote (Streamable HTTP) servers works.

```json
{
  "mcpServers": {
    "unitary": {
      "url": "https://unitary.cloud/mcp"
    }
  }
}
```

### Run it yourself (stdio)

For clients that only start local servers. Needs Node 20 or newer.

```json
{
  "mcpServers": {
    "unitary": {
      "command": "npx",
      "args": ["-y", "github:team-unitary/unitary-mcp"]
    }
  }
}
```

The package is not on npm yet, so `npx` installs it from this repository and builds it on first run.

## Things to ask

- "What is the cheapest GPU with at least 24 GB on Unitary?"
- "How much would 8 hours on an H100 cost?"
- "Which Claude models can I call through Unitary, and what do they cost per million tokens?"
- "What chain is Unitary on, and what is the CC contract address?"

## Tools

All five tools are read-only. They cannot spend credits, start a machine or see a wallet's private data.

### `list_gpus`

GPUs that can be rented right now, cheapest first, priced in CC and in US dollars.

| Argument | Type | Meaning |
|---|---|---|
| `search` | string | Text to find in the GPU name, for example `"4090"` or `"H100"`. |
| `minVramGb` | number | Only GPUs with at least this much video memory. |
| `maxCcPerHour` | number | Only GPUs that cost at most this many CC per hour (100 CC = $1). |
| `source` | `"provider"` or `"community"` | Datacenter machines, or machines listed by people. |
| `includeUnavailable` | boolean | Also show GPUs that are out of stock. Default `false`. |
| `limit` | 1 to 100 | How many to return. Default 20. |

```json
{
  "total": 38,
  "shown": 1,
  "usdPerCc": 0.01,
  "gpus": [
    {
      "listingId": "0x…",
      "gpu": "A4000 16GB",
      "vramGb": 16,
      "source": "provider",
      "provider": "runpod",
      "region": "global",
      "available": true,
      "ccPerMinute": 0.3,
      "ccPerHour": 18,
      "usdPerHour": 0.18
    }
  ]
}
```

### `quote_rental`

The exact cost of one GPU for a number of minutes. This is the amount locked when a rental starts; minutes that are not used are refunded.

| Argument | Type | Meaning |
|---|---|---|
| `listingId` | string, required | The `listingId` from `list_gpus`. |
| `minutes` | 1 to 43200, required | Minutes to prepay (up to 30 days). |
| `wallet` | address | Optional. Shows how much of the cost that wallet's bonus credits would cover. |

```json
{ "listingId": "0x…", "minutes": 60, "costCc": 18, "costUsd": 0.18, "ccPerMinute": 0.3 }
```

### `list_ai_models`

AI models that can be called through Unitary with credits, with the price per million input and output tokens.

| Argument | Type | Meaning |
|---|---|---|
| `search` | string | Text to find in the model id, name or maker, for example `"claude"`. |
| `limit` | 1 to 200 | How many to return. Default 50. |

### `platform_stats`

Public usage numbers: total jobs, minutes of compute billed, jobs running now and community GPUs online. No arguments.

### `network_info`

The chain Unitary runs on (chain id, RPC URL, block explorer), the Unitary contract addresses, the fixed credit price and the LLM key providers it accepts. No arguments.

## Settings

Only for the stdio server you run yourself.

| Variable | Default | Meaning |
|---|---|---|
| `UNITARY_API` | `https://api.unitary.cloud` | The Unitary backend to read from. |

## How it works

The server is a thin layer over Unitary's public REST API (`https://api.unitary.cloud`), documented at [unitary.cloud/docs/api](https://unitary.cloud/docs/api). It adds filtering, sorting and dollar prices, and turns API errors into messages a model can act on.

- `src/api.ts`: the public API client.
- `src/server.ts`: the tools.
- `src/index.ts`: the stdio entry point.

The hosted endpoint serves the same `src/server.ts` over Streamable HTTP from the Unitary web app. It keeps no sessions and stores nothing about the caller.

## Roadmap

1. **Read-only tools.** Done, live.
2. **Wallet mode (stdio only).** An agent with its own wallet will be able to check its balance, rent a GPU, wait until it is running, get SSH access, top up and stop. The key stays on the user's machine. Spending tools will show the quote first and act only when confirmed, with a limit per job and per day.
3. **npm.** Publishing as `@unitary/mcp`.

## Develop

Needs Node 24 or newer, because the source and tests run as TypeScript directly.

```bash
npm install
npm run typecheck
npm test                                   # 10 tests: a real MCP client against a fake API
npm run smoke                              # starts the stdio server and calls every tool against UNITARY_API
npm run smoke:http https://unitary.cloud/mcp   # the same checks against the hosted endpoint
```

## Unitary on Robinhood Chain

Mainnet, chain id 4663. Unitary has two official tokens, at two different contracts.

| Token | Address | What it is |
|---|---|---|
| CC | `0xea54f58c35ee4524a6e72154ec12557967bc8996` | The compute credit. Fixed price, 1 CC = $0.01. |
| UNTR | `0x638d22df6f049a1c56abe9ab0e72a561a14a8680` | The Unitary token. Trades on the open market. |

Every contract address is listed at [unitary.cloud/docs/contracts](https://unitary.cloud/docs/contracts), and `network_info` returns the platform contracts live.

## Links

- Website: [unitary.cloud](https://unitary.cloud)
- App: [unitary.cloud/app](https://unitary.cloud/app)
- Docs: [unitary.cloud/docs](https://unitary.cloud/docs)
- Security statement: [unitary.cloud/security.txt](https://unitary.cloud/security.txt)
- TypeScript SDK: [team-unitary/sdk](https://github.com/team-unitary/sdk)
- X: [@UnitaryCompute](https://x.com/UnitaryCompute)
- Contact: contact@unitary.cloud

## License

See [LICENSE](LICENSE). The MCP SDK and other dependencies keep their own licences.
