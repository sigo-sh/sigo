#!/usr/bin/env python3
"""SIGLA-789 spike：testnet 只读 API 锚——delegatorSummary + HYPE/USDC markPx + 三种口径的 staking USD 估值。
用法：python3 staking_anchor.py [address]
"""
import json
import sys
import urllib.request
from decimal import Decimal

URL = "https://api.hyperliquid-testnet.xyz/info"
ADDR = sys.argv[1] if len(sys.argv) > 1 else "0x7FEA6971Eb1663623690Edbb779a05DD9440d824"


def info(body):
    req = urllib.request.Request(URL, json.dumps(body).encode(), {"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))


summary = info({"type": "delegatorSummary", "user": ADDR})
meta, ctxs = info({"type": "spotMetaAndAssetCtxs"})
hype = next(t["index"] for t in meta["tokens"] if t["name"] == "HYPE")
pair = next(u for u in meta["universe"] if u["tokens"] == [hype, 0])
mark = Decimal(ctxs[pair["index"]]["markPx"])
d = Decimal(summary["delegated"])
u = Decimal(summary["undelegated"])
p = Decimal(summary["totalPendingWithdrawal"])
print(json.dumps(summary))
print(f"HYPE/USDC ({pair['name']}) markPx = {mark}")
print(f"(delegated+undelegated) x mark           = {(d + u) * mark}")
print(f"(delegated+undelegated+pending) x mark   = {(d + u + p) * mark}")
print(f"pending x mark                            = {p * mark}")
