"""Legacy oracle implementation of the invoice parser."""

from __future__ import annotations

import json
from decimal import Decimal, ROUND_HALF_UP
from typing import Any


def parse_items(raw_invoice: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for row in raw_invoice.get("items", []):
        desc = str(row.get("desc", "")).strip()
        if not desc:
            continue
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
    raw_tax = Decimal(subtotal) * Decimal(tax_bps) / Decimal(10000)
    tax = int(raw_tax.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return {
        "subtotal": subtotal,
        "tax": tax,
        "total": subtotal + tax,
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
