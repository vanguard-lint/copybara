"""Target implementation with two seeded parity bugs for exercising Copybara.

Seeded bug 1 (parse): keeps blank-description line items instead of skipping them.
Seeded bug 2 (calculate): uses banker's rounding (`round()`) instead of ROUND_HALF_UP.
"""

from __future__ import annotations

import json
from typing import Any


def parse_items(raw_invoice: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for row in raw_invoice.get("items", []):
        desc = str(row.get("desc", "")).strip()
        items.append(
            {
                "desc": desc,
                "qty": int(row["qty"]),
                "unit_cents": int(row["unit_cents"]),
            }
        )
    return items


def calculate_totals(items: list[dict[str, Any]], tax_bps: int) -> dict[str, int]:
    subtotal = sum(item["qty"] * item["unit_cents"] for item in items)
    tax = round(subtotal * tax_bps / 10000)
    return {
        "subtotal": subtotal,
        "tax": int(tax),
        "total": subtotal + int(tax),
    }


def render_summary(invoice_id: str, totals: dict[str, int]) -> str:
    return (
        f"INV:{invoice_id}|SUB:{totals['subtotal']}|"
        f"TAX:{totals['tax']}|TOT:{totals['total']}"
    )


def run_checkpoints(raw_invoice: dict[str, Any]) -> dict[str, Any]:
    items = parse_items(raw_invoice)
    totals = calculate_totals(items, int(raw_invoice.get("tax_bps", 0)))
    summary = render_summary(str(raw_invoice["id"]), totals)
    return {
        "steps": [
            {"name": "parse", "pieces": {"items": json.dumps(items, sort_keys=True)}},
            {"name": "calculate", "pieces": {"totals": json.dumps(totals, sort_keys=True)}},
            {"name": "render", "pieces": {"summary": summary}},
        ]
    }
