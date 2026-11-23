"""SIGLA-990 复核脚本：用 raw/ 下的官方 DOM 与页面加载时刻的 8 地址 clearinghouseState，
逐列检验 Parent Vault 聚合口径。用法：python3 verify_positions.py（在 raw/ 目录内）。

只纳入「DOM 净 size == API 净 Σszi」的币种（DOM 冻结在页面加载快照，API 早约 40s，
其间 HLP 持续成交，size 变了的币种无法对账）。
"""

import json
from decimal import Decimal as D, getcontext

getcontext().prec = 40
PARENT = "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303"

api = json.load(open("api_clearinghouse_at_load.json"))
dom = json.load(open("dom_positions_sample1.json"))
balances = json.load(open("dom_balances.json"))

legs: dict[str, list[dict]] = {}
for addr, s in api.items():
    for ap in s["clearinghouseState"]["assetPositions"]:
        legs.setdefault(ap["position"]["coin"], []).append(ap["position"])


def num(text: str) -> D:
    t = text.replace(",", "").replace("$", "").replace("USDC", "").replace("+", "")
    return D(t.replace("%", "").replace("(", "").replace(")", "").strip().split(" ")[0])


def same_precision(value: D, shown: D) -> D:
    return value.quantize(D(1).scaleb(shown.as_tuple().exponent))


parent = api[PARENT]["clearinghouseState"]
parent_cross_av = D(parent["crossMarginSummary"]["accountValue"])
L = D("0.01")  # 拟合所得常数 l；见 FINDINGS「Liq. Price」

stats = {k: [0, 0] for k in ("entry", "pnl", "pnlBeatsSumUpnl", "roe", "margin", "funding", "liq", "longNA")}
misses: list[tuple] = []
for row in dom["rows"]:
    coin = row[0].split("\xa0")[0].strip()
    ps = legs[coin]
    net = sum(D(p["szi"]) for p in ps)
    if abs(net) != num(row[1]):
        continue
    gross = sum(abs(D(p["szi"])) for p in ps)
    lev = ps[0]["leverage"]["value"]
    # Entry = Σ|szi|·entryPx / Σ|szi|（按 gross 加权，不是按净 size）
    entry = sum(abs(D(p["szi"])) * D(p["entryPx"]) for p in ps) / gross
    value = num(row[2])  # Position Value = |net| × mark（DOM 原值，mark 取加载时刻）
    mark = value / abs(net)
    pnl = net * (mark - entry)
    roe = pnl / (abs(net) * entry / lev) * 100
    margin = value / lev
    funding = -sum(D(p["cumFunding"]["sinceOpen"]) for p in ps)

    def check(key: str, ok: bool, detail) -> None:
        stats[key][1] += 1
        stats[key][0] += ok
        if not ok:
            misses.append((key, coin, detail))

    shown_entry = num(row[3])
    check("entry", same_precision(entry, shown_entry) == shown_entry, (row[3], entry))
    shown_pnl = num(row[5].split(" ")[0])
    check("pnl", abs(pnl - shown_pnl) <= D("0.02"), (row[5], pnl))
    # 判别：候选 ΣuPnL（各腿未实现盈亏直接求和）离 DOM 更远 ⇒ 否证
    sum_upnl = sum(D(p["unrealizedPnl"]) for p in ps)
    check("pnlBeatsSumUpnl", abs(pnl - shown_pnl) < abs(sum_upnl - shown_pnl), (row[5], pnl, sum_upnl))
    check("roe", abs(roe - num(row[5].split(" ", 1)[1])) <= D("0.06"), (row[5], roe))
    check("margin", abs(margin - num(row[7])) <= D("0.005"), (row[7], margin))
    check("funding", funding.quantize(D("0.01")) == num(row[8].replace("-$", "-")), (row[8], funding))
    if net > 0:
        stats["longNA"][1] += 1
        stats["longNA"][0] += row[6] == "N/A"
    else:
        liq = mark + parent_cross_av / abs(net) / (1 + L)
        shown = num(row[6])
        check("liq", abs(liq - shown) / shown < D("0.0002"), (row[6], liq))

for k, (ok, n) in stats.items():
    print(f"{k:8s} {ok}/{n}")
for m in misses:
    if m[0] != "pnlBeatsSumUpnl":
        print("miss", m[0], m[1], m[2][0], round(m[2][1], 6))
    else:
        print("miss", m)

total = sum(D(s["clearinghouseState"]["marginSummary"]["accountValue"]) for s in api.values())
dom_total, dom_avail = num(balances["rows"][1][1]), num(balances["rows"][1][2])
dom_margin_sum = sum(num(r[7]) for r in dom["rows"])
print("Σ accountValue (API@load)", total, "DOM Total", dom_total)
print("DOM Total − Available", dom_total - dom_avail, "Σ DOM Margin 列", dom_margin_sum)
