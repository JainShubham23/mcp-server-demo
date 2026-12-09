"""Shipment tracker: a demo MCP server that runs on dummy logistics data.

Every customer, shipment, and location is fictional. Data lives in data/shipments.json.
The server talks over stdio, so it must never print to stdout.
"""

import csv
import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path

from mcp.server.fastmcp import FastMCP

DATA_DIR = Path(__file__).parent / "data"
DATA_FILE = DATA_DIR / "shipments.json"
CARRIERS_FILE = DATA_DIR / "carriers.csv"
CONTRACTS_SQL = DATA_DIR / "contracts.sql"
SOP_DIR = DATA_DIR / "sop"
POLICY_FILE = Path(__file__).parent / "access_policy.json"

mcp = FastMCP(
    "shipment-tracker-demo",
    instructions=(
        "Dummy logistics data. Access depends on the TRACKER_ROLE the server starts with. "
        "Shipments: search_shipments, get_shipment, lane_performance, delayed_shipments. "
        "Carriers: list_carriers. Internal rates: get_customer_contract. "
        "Procedures: search_sops. Live tracking: get_live_position (needs TRACKER_API_TOKEN)."
    ),
)


def _authorize(source: str) -> None:
    role = os.environ.get("TRACKER_ROLE", "guest")
    roles = json.loads(POLICY_FILE.read_text(encoding="utf-8"))["roles"]
    if source not in roles.get(role, []):
        raise PermissionError(f"access_denied: role '{role}' cannot read source '{source}'")


def _load() -> dict:
    # Every read of the shipment data goes through this gate.
    _authorize("shipments_tms")
    with DATA_FILE.open(encoding="utf-8") as f:
        return json.load(f)


def _contracts_connection() -> sqlite3.Connection:
    # In-memory: SQLite file locks are unreliable on network shares, and this data is dummy.
    conn = sqlite3.connect(":memory:")
    conn.executescript(CONTRACTS_SQL.read_text(encoding="utf-8"))
    return conn


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts)


def _delay_hours(s: dict) -> float:
    end = s["actual_delivery"] or s["eta"]
    delta = _parse(end) - _parse(s["promised"])
    return round(max(delta.total_seconds() / 3600, 0.0), 1)


def _summary(s: dict) -> dict:
    return {
        "id": s["id"],
        "customer": s["customer"],
        "route": f"{s['origin']} -> {s['destination']}",
        "mode": s["mode"],
        "status": s["status"],
        "promised": s["promised"],
        "eta": s["actual_delivery"] or s["eta"],
        "delay_hours": _delay_hours(s),
    }


@mcp.tool()
def search_shipments(
    customer: str | None = None,
    status: str | None = None,
    origin: str | None = None,
    destination: str | None = None,
    limit: int = 20,
) -> list[dict]:
    """Search dummy shipments. Text filters are case-insensitive substring matches.

    status must be one of: in_transit, at_customs, exception, delivered.
    """
    matches = []
    for s in _load()["shipments"]:
        if customer and customer.lower() not in s["customer"].lower():
            continue
        if status and s["status"] != status.lower():
            continue
        if origin and origin.lower() not in s["origin"].lower():
            continue
        if destination and destination.lower() not in s["destination"].lower():
            continue
        matches.append(_summary(s))
    return matches[: max(1, min(limit, 100))]


@mcp.tool()
def get_shipment(shipment_id: str) -> dict:
    """Return one shipment (for example SHP-1004) with its event timeline and notes."""
    wanted = shipment_id.strip().upper()
    for s in _load()["shipments"]:
        if s["id"].upper() == wanted:
            return {**_summary(s), "notes": s.get("notes"), "events": s["events"]}
    return {"error": f"No shipment found with id '{shipment_id}'."}


@mcp.tool()
def lane_performance(origin: str, destination: str) -> dict:
    """On-time rate and average transit time for delivered shipments on a lane.

    origin and destination are case-insensitive substring matches, e.g. "Chennai" and "Houston".
    """
    lane = [
        s
        for s in _load()["shipments"]
        if origin.lower() in s["origin"].lower()
        and destination.lower() in s["destination"].lower()
    ]
    delivered = [s for s in lane if s["status"] == "delivered"]
    result = {
        "origin": origin,
        "destination": destination,
        "shipments_total": len(lane),
        "delivered": len(delivered),
    }
    if not delivered:
        return {**result, "message": "No delivered shipments on this lane yet."}

    on_time = sum(
        1 for s in delivered if _parse(s["actual_delivery"]) <= _parse(s["promised"])
    )
    transit_days = [
        (_parse(s["actual_delivery"]) - _parse(s["ship_date"])).total_seconds() / 86400
        for s in delivered
    ]
    return {
        **result,
        "on_time_rate_pct": round(100 * on_time / len(delivered), 1),
        "avg_transit_days": round(sum(transit_days) / len(transit_days), 1),
    }


@mcp.tool()
def delayed_shipments(min_delay_hours: float = 0.0) -> list[dict]:
    """List shipments whose ETA (or actual delivery) is after the promised date, worst first.

    Includes open loads that are running late and delivered loads that arrived late.
    Use min_delay_hours to filter out small slips.
    """
    rows = [_summary(s) for s in _load()["shipments"]]
    threshold = max(min_delay_hours, 0.0)
    late = [r for r in rows if r["delay_hours"] > threshold]
    return sorted(late, key=lambda r: r["delay_hours"], reverse=True)


@mcp.tool()
def list_carriers(mode: str | None = None) -> list[dict]:
    """List carriers from the carrier master CSV, optionally filtered by mode (ocean, air, road)."""
    _authorize("carriers_csv")
    with CARRIERS_FILE.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    if mode:
        rows = [r for r in rows if mode.lower() in r["modes"].lower()]
    return rows


@mcp.tool()
def get_customer_contract(customer: str) -> list[dict]:
    """Internal rate contracts for a customer, with rates in USD per kg. Restricted to internal roles."""
    _authorize("contracts_db")
    conn = _contracts_connection()
    try:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT customer, lane, mode, rate_usd_per_kg, valid_until FROM contracts "
            "WHERE LOWER(customer) LIKE ? ORDER BY valid_until",
            (f"%{customer.lower()}%",),
        ).fetchall()
    finally:
        conn.close()
    return [dict(r) for r in rows]


@mcp.tool()
def search_sops(keyword: str) -> list[dict]:
    """Search standard operating procedures (markdown files) for a keyword and return matching lines."""
    _authorize("sop_docs")
    hits = []
    for path in sorted(SOP_DIR.glob("*.md")):
        lines = path.read_text(encoding="utf-8").splitlines()
        matches = [line for line in lines if keyword.lower() in line.lower()]
        if matches:
            hits.append(
                {"document": path.name, "title": lines[0].lstrip("# ").strip(), "matches": matches}
            )
    return hits


@mcp.tool()
def get_live_position(shipment_id: str) -> dict:
    """Last-known position from the external tracking API. Needs TRACKER_API_TOKEN to be set."""
    _authorize("live_api")
    # Mock: a real carrier API would validate the token with the provider.
    if not os.environ.get("TRACKER_API_TOKEN"):
        raise PermissionError("401 unauthorized: TRACKER_API_TOKEN is not set for the tracking API")
    wanted = shipment_id.strip().upper()
    for s in _load()["shipments"]:
        if s["id"].upper() == wanted:
            last = s["events"][-1]
            return {
                "id": s["id"],
                "last_known_location": last["location"],
                "last_event_time": last["time"],
                "source": "mock tracking API",
            }
    return {"error": f"No shipment found with id '{shipment_id}'."}


@mcp.resource("shipments://summary")
def shipments_summary() -> str:
    """Counts by status for the dummy dataset."""
    data = _load()
    by_status: dict[str, int] = {}
    for s in data["shipments"]:
        by_status[s["status"]] = by_status.get(s["status"], 0) + 1
    return json.dumps(
        {"as_of": data["as_of"], "total": len(data["shipments"]), "by_status": by_status},
        indent=2,
    )


@mcp.prompt()
def daily_ops_brief() -> str:
    """Morning operations briefing for the logistics team."""
    return (
        "Use the shipment-tracker tools. Call delayed_shipments, then get_shipment for the "
        "three worst delays. Write a short ops briefing: what is late, why (use the notes "
        "and events), and the next action for each. Use only data returned by the tools."
    )


if __name__ == "__main__":
    mcp.run()
