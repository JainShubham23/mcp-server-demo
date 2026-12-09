# Shipment Tracker MCP Server (demo)

A small [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI assistant
(VS Code Copilot Chat, Claude Desktop, or any MCP client) query logistics shipments, lane
performance, and delay risk.

> Customers, shipments, carriers, contracts, and SOPs under `data/` are fictional. The tracking API is a mock.

This demo also shows **access control**. Each tool reads from a named data source, and a role
decides which sources the assistant may use. A denied call returns a clear error instead of data.

## Use case

Logistics operations teams spend a lot of time answering the same questions:

- Which loads are late right now, and why?
- How reliable is the Chennai → Houston ocean lane this month?
- What is the full event history for shipment SHP-1004?

Without MCP, someone has to open the TMS, filter screens, and copy data into a summary. With this
server, the assistant calls the tools directly and answers in plain language, grounded in the
shipment data rather than guesses.

Typical users:

- **Ops managers** who want a morning briefing ("what needs attention today?").
- **Account managers** checking one customer's loads before a call.
- **Analysts** comparing lane performance without writing SQL.

## What it exposes

| Type | Name | What it does |
|------|------|--------------|
| Tool | `search_shipments` | Filter by customer, status, origin, or destination. Status is `in_transit`, `at_customs`, `exception`, or `delivered`. |
| Tool | `get_shipment` | One shipment with its notes and full event timeline. |
| Tool | `lane_performance` | On-time rate and average transit days for delivered loads on a lane. |
| Tool | `delayed_shipments` | Late open and delivered loads, worst first. Optional `min_delay_hours` threshold. |
| Tool | `list_carriers` | Carrier directory (CSV). Optional `mode` filter: `air`, `ocean`, or `road`. |
| Tool | `get_customer_contract` | Contracted lanes, rates, and validity dates for one customer (SQL). |
| Tool | `search_sops` | Keyword search over standard operating procedure documents (Markdown). |
| Tool | `get_live_position` | Last-known position from the external tracking API. Needs `TRACKER_API_TOKEN`. |
| Resource | `shipments://summary` | Shipment counts by status and the dataset's as-of time. |
| Prompt | `daily_ops_brief` | Reusable prompt that turns the tools into a short ops briefing. |

Delay is measured against the promised date. An open shipment uses its ETA. A delivered shipment
uses its actual delivery time.

## Data sources

Each source imitates a different real-world system. Only the loader changes when you connect the
real one.

| Source ID | Tools that use it | Demo file | Real-world equivalent |
|-----------|-------------------|-----------|-----------------------|
| `shipments_tms` | `search_shipments`, `get_shipment`, `lane_performance`, `delayed_shipments`, the summary resource | `data/shipments.json` | TMS (transport management system) export |
| `carriers_csv` | `list_carriers` | `data/carriers.csv` | Carrier master list exported from an ERP or spreadsheet |
| `contracts_db` | `get_customer_contract` | `data/contracts.sql` | Relational database holding rate contracts |
| `sop_docs` | `search_sops` | `data/sop/*.md` | Wiki or document store of procedures |
| `live_api` | `get_live_position` | Mock inside `server.py` | Third-party tracking API that needs an API key |

The contracts database is built **in memory** on each call from `data/contracts.sql`. The data
folder can sit on a network share where SQLite file locks are unreliable, so a file-based `.db`
can fail with "database is locked". In-memory data resets on every call, which is fine for a demo.

## Access control

Access is decided by two settings, both read when the server starts:

- **`TRACKER_ROLE`** picks the role. If it is unset, the role is `guest`. An unknown role gets no sources.
- **`access_policy.json`** maps each role to the sources it may read.

| Role | Sources it can read |
|------|---------------------|
| `ops` | all five sources |
| `partner` | `shipments_tms`, `carriers_csv`, `sop_docs` |
| `guest` (default) | `sop_docs` only |

Every tool checks its source before it reads data. A check that fails raises
`access_denied: role '<role>' cannot read source '<source>'`.

`get_live_position` also needs **`TRACKER_API_TOKEN`**. Without it the call fails with a 401 error.
The mock API accepts any non-empty token. A real provider would validate the token.

## Demo: allowed vs denied

`demo_access.py` starts the server under four setups and runs the same calls against each one:

```bash
python demo_access.py
```

Condensed expected result (the script exits with code 0 and prints the full responses):

```
### ops role, API token set
  ALLOWED  search_shipments / list_carriers / search_sops / get_customer_contract / get_live_position

### ops role, no API token
  DENIED   get_live_position      401 unauthorized: TRACKER_API_TOKEN is not set

### partner role, API token set
  DENIED   get_customer_contract  role 'partner' cannot read source 'contracts_db'
  DENIED   get_live_position      role 'partner' cannot read source 'live_api'

### no role configured (defaults to guest)
  DENIED   search_shipments / list_carriers / get_customer_contract / get_live_position
  ALLOWED  search_sops
```

The negative cases matter most. They show that the assistant cannot reach data beyond the role's
scope, even when the tool exists.

## Setup

Requires Python 3.10 or newer.

```bash
cd mcp-server
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

`requirements.txt` pins `mcp<2` because this code uses the `FastMCP` API from the 1.x SDK.

## Try it without a client

The MCP Inspector opens a browser UI where you can list tools and call them by hand:

```bash
npx @modelcontextprotocol/inspector .venv/bin/python server.py
```

On Windows, use `.venv\Scripts\python.exe server.py` instead.

## Dashboard

`dashboard/` is a static page that shows the same demo visually: which sources each role can reach, the shipments, and the tool-call log with allowed and denied outcomes.

```bash
python dashboard/build_dashboard.py   # runs the server under each role and writes dashboard/data.js
```

Then open `dashboard/index.html` in a browser. Use the role buttons at the top to switch scenarios. Re-run the build script after changing data or `access_policy.json`. The page itself makes no network calls. Some browsers block `file://` pages, in which case serve the folder with `python -m http.server` from inside `dashboard/`.

## Connect to an MCP client

Use absolute paths in client config files.

### VS Code (Copilot Chat)

Add this to `.vscode/mcp.json` in your workspace, or run **MCP: Add Server** from the command palette:

```json
{
  "servers": {
    "shipment-tracker-demo": {
      "type": "stdio",
      "command": "/absolute/path/to/mcp-server/.venv/bin/python",
      "args": ["/absolute/path/to/mcp-server/server.py"],
      "env": {
        "TRACKER_ROLE": "ops",
        "TRACKER_API_TOKEN": "demo-token"
      }
    }
  }
}
```

### Claude Desktop

Add this to `claude_desktop_config.json`, then restart the app:

```json
{
  "mcpServers": {
    "shipment-tracker-demo": {
      "command": "/absolute/path/to/mcp-server/.venv/bin/python",
      "args": ["/absolute/path/to/mcp-server/server.py"],
      "env": {
        "TRACKER_ROLE": "ops",
        "TRACKER_API_TOKEN": "demo-token"
      }
    }
  }
}
```

Change `TRACKER_ROLE` to `partner` or `guest` to see access denied in the client. Remove
`TRACKER_API_TOKEN` to see the 401 error from `get_live_position`.

## Example prompts

Once connected, try:

- "Which shipments are delayed more than 24 hours? Explain the cause for each."
- "Show the full timeline for SHP-1004 and tell me what action is needed."
- "What is the on-time rate for Chennai → Houston?"
- "Search for Contoso Motors loads that are in transit or in exception."
- "What rate does Acme Industrial have on Chennai → Chicago by air?"
- "Which carriers handle ocean freight?"
- "What does the SOP say to do when a shipment is held at customs?"
- "Where is SHP-1004 right now?" (needs `ops` role and a token)
- "Run the daily ops brief."

## Scaling to real-world use

This demo is built for a single user on one machine. The table lists what would need to change before real users, real data, or several teams depend on it.

| Area | Demo today | What to change for production |
|---|---|---|
| Transport | `stdio`: one server process per client | Use the SDK's HTTP transport, run it as a container behind a load balancer, and add replicas. Each tool call is independent, so the server can scale out. |
| Identity | Role comes from `TRACKER_ROLE` in the client config, so anyone who can edit the config can pick any role | Authenticate each user (OIDC/OAuth, or per-client API keys). Derive the role from the identity provider's groups on every request. Never trust a role sent by the client. |
| Access policy | `access_policy.json` is re-read on every check, with no versioning or review | Store policy in a versioned place (config repo or policy service). Test the full role × source matrix in CI. Keep default-deny. |
| Live API auth | Any non-empty `TRACKER_API_TOKEN` is accepted (mock) | Validate tokens with the real provider. Keep secrets in a secrets manager (Key Vault, AWS Secrets Manager, etc.), rotate them, and never log them. |
| Data sources | JSON, CSV, and SQL files. `_load()` reads the whole JSON file on every call. The contracts DB is rebuilt in memory on every call. | Replace each file with a connector to the real system (TMS, ERP, warehouse DB). Use connection pooling, push filters and limits down to the database, and add indexes on status, customer, and promised date. |
| Caching | None | Cache slow-changing data (carrier master, contracts) with a short TTL. Keep shipment status fresh or cache it for seconds only. |
| Pagination | `limit` is capped at 100, and filtering happens in Python after a full read | Use server-side filters and cursor-based pagination. Cap response size so results don't flood the model's context. |
| External calls | No timeouts or retries on the mock API | Set per-call timeouts, retry with backoff on transient errors, and add a circuit breaker so a slow provider can't stall every tool. |
| Rate limits and quotas | None | Limit calls per user and per role. Watch for runaway agent loops. |
| Audit logging | The server writes nothing. The dashboard log is built from demo runs. | Write a structured audit record for every tool call: user, role, tool, arguments, source, allowed or denied, row count, latency. Store it append-only with a retention policy, and redact PII and tokens. |
| Error messages | Denials name the role and the source (`access_denied: role 'guest' cannot read source 'live_api'`) | Return a generic "not permitted" to the client and keep the detail in the audit log. This avoids revealing the internal source layout. |
| Field-level access | Access is per source. Every field in an allowed source is returned. | Filter fields by role too (for example, hide customer contact details from `partner`). Mask or drop personal data before it leaves the server. |
| Observability | None | Export metrics (calls per tool, denial rate, error rate, p95 latency), add a health endpoint, and add tracing across the server and its data sources. |
| Dashboard | Static page built from a snapshot, regenerated by hand | Read from the audit log and metrics store instead. Put the dashboard behind the same authentication as the server. |
| Testing | `demo_access.py` is a smoke demo with no assertions | Add a pytest suite covering the policy matrix, each tool's output schema, denial behavior, and timeouts. Run load tests before launch. |
| Configuration | Environment variables set per client | Use per-environment config from a secrets-aware store. Keep the same code in dev, staging, and prod, with only config differing. |
| Dependencies | `mcp>=1.2,<2`, unpinned transitive packages | Pin exact versions with a lock file. Schedule regular SDK upgrades, since the 2.x API differs. |
| Deployment | Run by hand or from a client config | Build a container image, add a health check and graceful shutdown, inject secrets at runtime, and roll out with a staged release. |


