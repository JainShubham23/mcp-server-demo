"""Show the same tool calls allowed or denied depending on the role and token the server starts with.

Run from the mcp-server folder with the venv python:  python demo_access.py
"""

import asyncio
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

SERVER = Path(__file__).parent / "server.py"

CALLS = [
    ("search_shipments", {"status": "exception"}),  # shipments_tms
    ("list_carriers", {"mode": "ocean"}),  # carriers_csv
    ("search_sops", {"keyword": "customs"}),  # sop_docs
    ("get_customer_contract", {"customer": "Contoso"}),  # contracts_db
    ("get_live_position", {"shipment_id": "SHP-1004"}),  # live_api, needs a token
]

SCENARIOS = [
    ("ops role, API token set", {"TRACKER_ROLE": "ops", "TRACKER_API_TOKEN": "demo-token"}),
    ("ops role, no API token", {"TRACKER_ROLE": "ops"}),
    ("partner role, API token set", {"TRACKER_ROLE": "partner", "TRACKER_API_TOKEN": "demo-token"}),
    ("no role configured (defaults to guest)", {}),
]


def summarize(result) -> str:
    data = result.structuredContent if result.structuredContent is not None else result.content[0].text
    value = data.get("result", data) if isinstance(data, dict) else data
    if isinstance(value, list):
        return f"{len(value)} record(s)"
    return str(value)[:70]


async def run_scenario(name: str, env: dict) -> None:
    params = StdioServerParameters(command=sys.executable, args=[str(SERVER)], env=env)
    print(f"\n### {name}")
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            for tool, args in CALLS:
                result = await session.call_tool(tool, args)
                if result.isError:
                    print(f"  DENIED   {tool:<22} {result.content[0].text}")
                else:
                    print(f"  ALLOWED  {tool:<22} {summarize(result)}")


async def main() -> None:
    for name, env in SCENARIOS:
        await run_scenario(name, env)


asyncio.run(main())
