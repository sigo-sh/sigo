"""Explore 功能区（ADR-0193 第 3 阶段）：Markets、Explore 四子标签、Fees、Referrals。结构与文案照 apps/mobile 现行实现。
旧稿的 Home 不迁（SIGLA-1654 已删 Home，落地页改为 Bot）；Leaderboard 只作 Explore 子标签（无独立屏）。
用法：python3 -I gen_explore.py <canvas project 目录>
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mobile_common import *  # noqa: E402,F403

OUT = sys.argv[1]
MARKETS = "mobile-markets.dc.html"
MARKETS_OC = "mobile-markets-outcome.dc.html"
EARN = "mobile-explore-earn.dc.html"
VAULTS = "mobile-explore-vaults.dc.html"
STAKING = "mobile-explore-staking.dc.html"
LEADER = "mobile-explore-leaderboard.dc.html"
FEES = "mobile-fees.dc.html"
REFERRALS = "mobile-referrals.dc.html"
JOIN = "mobile-referrals-join.dc.html"
PERP = "mobile-trade-perp.dc.html"
PORTFOLIO = "mobile-portfolio.dc.html"
VAULT = "mobile-vault-detail.dc.html"






def nav_tabs(items, active, size=16, gap=22, bar="var(--foreground)", bar_h=3):
    out = []
    for label, href in items:
        on = label == active
        u = f'<span style="position: absolute; left: 0; right: 0; bottom: -1px; height: {bar_h}px; border-radius: 2px; background: {bar}"></span>' if on else ""
        out.append(f'<a href="{href}" style="position: relative; flex-shrink: 0; padding-bottom: 9px; text-decoration: none; font-size: {size}px; line-height: {round(size * 1.3)}px; '
                   f'font-weight: {700 if on else 500}; color: var({"--foreground" if on else "--text-3"})">{label}{u}</a>')
    return f'<nav style="display: flex; gap: {gap}px; overflow: hidden; border-bottom: 1px solid var(--hair)">' + "".join(out) + "</nav>"


# ---------------- Markets ----------------
MKT_TABS = [("Favorites", MARKETS), ("All", MARKETS), ("Crypto", MARKETS), ("TradFi", MARKETS), ("Spot", MARKETS), ("Outcome", MARKETS_OC)]


def market_row(fav, letter, color, base, quote, tags, vol, px, chg, tone, href=PERP, pct_logo=False):
    star = icon("star", 18, "var(--warning)" if fav else "var(--text-3)")
    logo = (f'<span style="width: 28px; height: 28px; border-radius: 999px; background: var(--surface-2); display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: var(--muted-foreground)">%</span>'
            if pct_logo else coin(letter, color, 28))
    tag_html = "".join(f'<span style="font-family: {MONO}; font-size: 11px; line-height: 14px; padding: 1px 4px; border-radius: 4px; background: var(--surface-2); color: var(--muted-foreground)">{t}</span>' for t in tags)
    row = (f'<div style="display: flex; align-items: center; gap: 8px; padding: 10px 16px 10px 0">'
           f'<span style="width: 40px; display: flex; justify-content: center">{star}</span>{logo}'
           f'<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px"><span style="display: flex; align-items: center; gap: 4px; font-size: 16px; font-weight: 700"><span>{base}<span style="font-weight: 500; color: var(--muted-foreground)">{quote}</span></span>{tag_html}</span>'
           f'{mono("Vol " + vol, 12, 400, "var(--muted-foreground)")}</div>'
           f'<div style="text-align: right; display: flex; flex-direction: column; gap: 2px">{mono(px, 16, 600)}{mono(chg, 12, 500, "var(--" + tone + ")")}</div></div>')
    return link(href, f"Open {base}{quote}", row)


def markets_screen(outcome=False):
    search = (f'<div style="padding: 54px 16px 0"><label style="height: 44px; border-radius: 12px; background: var(--surface-2); padding: 0 13px; display: flex; align-items: center; gap: 9px">'
              f'{icon("search", 17, "var(--text-3)")}<input placeholder="Search markets" aria-label="Search markets" style="flex: 1; min-width: 0; border: none; outline: none; background: transparent; color: var(--foreground); font-family: inherit; font-size: 16px">'
              f'<span style="width: 1px; height: 18px; background: var(--hair)"></span><span style="display: flex; align-items: center; gap: 3px; font-size: 14px; font-weight: 600; color: var(--muted-foreground)">Strict{icon("chevron-down", 13)}</span></label></div>')
    tabs = f'<div style="padding: 12px 16px 0">{nav_tabs(MKT_TABS, "Outcome" if outcome else "All", 16)}</div>'
    if outcome:
        chips = '<div style="padding: 10px 16px 0">' + imp("LineTabs", "100%,26px", size="sm", items="Economics,Sports,Crypto,TradFi,Other", selected="Crypto") + "</div>"
        rows = [market_row(False, "", "", "BTC above 81,000 on Oct 31?", "", [], "$18.4K", "27¢", "+0.24", "long", pct_logo=True),
                market_row(False, "", "", "ETH above 2,400 on Oct 31?", "", [], "$9.2K", "48¢", "-0.03", "short", pct_logo=True),
                market_row(True, "", "", "SOL above 100 on Oct 31?", "", [], "$4.1K", "55¢", "+0.05", "long", pct_logo=True)]
    else:
        chips = ""
        rows = [market_row(True, "B", "#f7931a", "BTC", "-USDC", ["40x"], "$5.14M", "81,270", "+0.66%", "long"),
                market_row(False, "E", "#627eea", "ETH", "-USDC", ["25x"], "$3.48M", "2,363.0", "-0.48%", "short"),
                market_row(False, "HY", "#2bd4a3", "HYPE", "/USDC", ["Spot"], "$2.85M", "153.17", "-0.24%", "short", SPOT_HREF),
                market_row(False, "S", "#14f195", "SOL", "-USDC", ["10x"], "$335.9K", "102.18", "+0.14%", "long"),
                market_row(False, "X", "#23292f", "DYDX", "-USDC", ["20x"], "$243.9K", "0.10957", "-2.51%", "short"),
                market_row(False, "BN", "#f3ba2f", "BNB", "-USDC", ["10x"], "$179.9K", "749.76", "+1.23%", "long"),
                market_row(False, "D", "#c2a633", "DOGE", "-USDC", ["10x"], "$49.3K", "0.077386", "-0.89%", "short")]
    sort = (f'<div style="display: flex; justify-content: space-between; padding: 10px 16px 4px">{cap("Name / Vol ↓")}{cap("Last price / 24h")}</div>')
    return search + tabs + chips + sort + "".join(rows)


SPOT_HREF = "mobile-trade-spot.dc.html"


# ---------------- Explore ----------------
EXPLORE_TABS = [("Earn", EARN), ("Vaults", VAULTS), ("Staking", STAKING), ("Leaderboard", LEADER)]


def explore_head(active):
    return f'<div style="padding: 60px 18px 0">{nav_tabs(EXPLORE_TABS, active, 16, 21, "var(--primary)", 2)}</div>'


def stat(label, value, size=14):
    return f'<div style="display: flex; flex-direction: column; gap: 2px">{cap(label)}{mono(value, size, 700)}</div>'


def earn_screen():
    summary = (f'<div style="margin: 14px 16px 0; padding: 16px; border-radius: var(--rad-card); background: var(--card); display: flex; flex-direction: column; gap: 12px">'
               f'<span style="display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted-foreground)">Your Total Supplied{icon("information-circle-outline", 13)}</span>'
               f'{mono("$20.01", 30, 700)}<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px">{stat("Your Total Borrowed", "$0.00", 16)}{stat("Your Health Factor", "--", 16)}</div></div>')
    actions = ('<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; padding: 12px 16px 0">'
               + imp("Button", "100%,40px", variant="accent", size="md", full="{{ yes }}", label="Supply")
               + "".join(imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label=l) for l in ["Withdraw", "Borrow", "Repay"]) + "</div>")
    view = '<div style="padding: 14px 16px 0">' + imp("LineTabs", "100%,30px", size="kit", items="Supply & Borrow,Interest,Action History", selected="Supply & Borrow") + "</div>"
    rows = [("HY", "#2bd4a3", "HYPE", "LTV 65.00%", "0.00%", "—", ""), ("P", "#e98bd0", "PURR", "LTV 50.00%", "0.00%", "—", ""),
            ("US", "#2775ca", "USDC", "Not collateral", "0.22%", "20.01", "$20.01"), ("UT", "#26a17b", "USDT", "Not collateral", "0.03%", "—", "")]
    body = "".join(
        f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-top: 1px solid var(--hair)">{coin(l, c, 30)}'
        f'<span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-size: 14px; font-weight: 700">{n}</span>{cap(sub)}</span>'
        f'<span style="width: 64px; text-align: right">{mono(apy, 14, 700, "var(--long)")}</span>'
        f'<span style="width: 118px; text-align: right; display: flex; flex-direction: column">{mono(q, 13)}{mono(usd, 11, 400, "var(--muted-foreground)")}</span></div>'
        for l, c, n, sub, apy, q, usd in rows)
    section = (f'<div style="padding: 14px 16px 0"><div style="display: flex; justify-content: space-between; align-items: center"><span style="font-size: 16px; font-weight: 700">Supply</span>{imp("Chip", "80px,27px", label="Asset")}</div>'
               f'<div style="display: flex; padding: 10px 0 6px">{cap("Asset ↑")}<span style="flex: 1"></span><span style="width: 64px; text-align: right">{cap("APY")}</span><span style="width: 118px; text-align: right">{cap("Your Supplied")}</span></div>{body}</div>')
    return explore_head("Earn") + summary + actions + view + section


def vaults_screen():
    def vrow(name, leader, age, apr, tvl, tone, tag=""):
        t = imp("Tag", "50px,18px", label=tag, tone="accent") if tag else ""
        spark = (f'<svg viewBox="0 0 56 26" width="56" height="26" aria-hidden="true"><path d="M0 20 L10 16 L20 18 L30 10 L40 12 L56 {4 if tone == "long" else 22}" fill="none" stroke="var(--{tone})" stroke-width="1.5"></path></svg>')
        return link(VAULT, "Open " + name, f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-top: 1px solid var(--hair)">'
                f'<span style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px"><span style="display: flex; align-items: center; gap: 5px; font-size: 14px; font-weight: 700">{name}{t}</span>'
                f'{mono(leader + " · " + age, 12, 400, "var(--muted-foreground)")}</span><span style="width: 60px; display: flex; justify-content: center">{spark}</span>'
                f'<span style="width: 82px; text-align: right; display: flex; flex-direction: column">{mono(apr, 14, 700, "var(--" + tone + ")")}{mono(tvl, 12, 400, "var(--muted-foreground)")}</span></div>')
    head = (f'<div style="padding: 14px 16px 0; display: flex; flex-direction: column; gap: 12px">{stat("Total Value Locked", "$412,083,227", 24)}'
            + imp("SearchField", "100%,44px", placeholder="Search by vault address, name or leader...")
            + '<div style="display: flex; gap: 8px">' + imp("Chip", "200px,27px", label="Filter: None") + imp("Chip", "60px,27px", label="30D") + "</div></div>")
    proto = (f'<div style="padding: 14px 16px 0"><span style="font-size: 16px; font-weight: 700">Protocol Vaults</span>'
             f'<div style="display: flex; padding: 10px 0 6px">{cap("Vault · Leader · Age")}<span style="flex: 1"></span><span style="width: 60px; text-align: center">{cap("Snapshot")}</span><span style="width: 82px; text-align: right">{cap("APR ↓")}</span></div>'
             + vrow("Hyperliquidity Provider (HLP)", "0xdfc2…6c6", "880d", "+9.42%", "$389.2M", "long")
             + vrow("Liquidator", "0xdfc2…6c6", "880d", "+1.10%", "$12.4M", "long") + "</div>")
    users = (f'<div style="padding: 14px 16px 0"><span style="font-size: 16px; font-weight: 700">User Vaults</span>'
             + vrow("Delta Neutral Yield", "0x31ca…ec7a", "212d", "+24.81%", "$3.1M", "long")
             + vrow("Alpha Momentum", "You", "64d", "-3.20%", "$812K", "short", "Leader")
             + f'<div style="padding: 12px 0; text-align: center">{cap("2 of 1,284 user vaults")}</div></div>')
    return explore_head("Vaults") + head + proto + users


def staking_screen():
    overview = (f'<div style="margin: 14px 16px 0; padding: 16px; border-radius: var(--rad-card); background: var(--card); display: flex; flex-direction: column; gap: 10px">'
                f'<span style="display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted-foreground)">Your Stake{icon("information-circle-outline", 13)}</span>'
                f'<span>{mono("0.10", 30, 700)} <span style="font-size: 14px; color: var(--muted-foreground)">HYPE</span></span>{stat("Total Staked", "421,889,120 HYPE", 16)}'
                f'<div style="height: 1px; background: var(--hair)"></div><span style="font-size: 14px; font-weight: 700">Staking Balance</span>'
                + kv("Available to Transfer to Staking", "1.56 HYPE") + kv("Available to Stake", "0.00 HYPE") + kv("Total Staked", "0.10 HYPE") + kv("Pending Transfers to Spot", "0.00 HYPE", info=True) + "</div>")
    actions = ('<div style="display: flex; gap: 6px; padding: 12px 16px 0"><div style="flex: 1.6">' + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Spot ⇄ Staking") + "</div>"
               + '<div style="flex: 1">' + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Unstake") + "</div>"
               + '<div style="flex: 1">' + imp("Button", "100%,40px", variant="accent", size="md", full="{{ yes }}", label="Stake") + "</div></div>")
    tabs = '<div style="padding: 14px 16px 0">' + imp("LineTabs", "100%,30px", items="Validators,Reward History,Action History", selected="Validators") + "</div>"

    def vrow(name, desc, apr, stake, fee, staked=False):
        t = imp("Tag", "50px,18px", label="Staked", tone="accent") if staked else ""
        return (f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-top: 1px solid var(--hair)">'
                f'<span style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px"><span style="display: flex; align-items: center; gap: 5px; font-size: 14px; font-weight: 700">{name}{t}</span>'
                f'<span style="font-size: 12px; color: var(--muted-foreground)">{desc}</span></span><span style="width: 70px; text-align: right">{mono(apr, 14, 700, "var(--long)")}</span>'
                f'<span style="width: 96px; text-align: right; display: flex; flex-direction: column">{mono(stake, 13)}{cap(fee)}</span></div>')
    lst = ('<div style="padding: 10px 16px 0"><div style="display: flex; gap: 8px">' + imp("Chip", "110px,27px", label="Sort: Stake ↓") + imp("Chip", "70px,27px", label="APR 7D") + "</div>"
           + f'<div style="display: flex; padding: 10px 0 6px">{cap("Validator")}<span style="flex: 1"></span><span style="width: 70px; text-align: right">{cap("Est. APR")}</span><span style="width: 96px; text-align: right">{cap("Stake")}</span></div>'
           + vrow("Alchemy", "Guaranteed availability and uptime", "2.31%", "18.2M", "1% fee", True) + vrow("Hypurr Collective", "Community validator", "2.28%", "12.9M", "2% fee")
           + vrow("Nansen x HypurrCollective", "Data-driven staking", "2.25%", "9.4M", "3% fee") + "</div>")
    return explore_head("Staking") + overview + actions + tabs + lst


def leaderboard_screen():
    head = ('<div style="padding: 14px 16px 0; display: flex; flex-direction: column; gap: 10px">' + imp("SearchField", "100%,44px", placeholder="Search by wallet address...")
            + imp("Segmented", "100%,38px", items="24h,7D,30D,All-time", selected="30D") + "</div>")
    medals = ["#d4af37", "#c0c0c0", "#cd7f32"]
    rows = [("0x5117…ec09", "$999,976,589", "$1.2B", "+$4,201,883", "+12.4%"), ("0xe853…5b7e", "$459,325,538", "$842M", "+$2,019,441", "+8.9%"), ("0xefb6…c0c9", "$335,491,872", "$512M", "+$1,388,020", "+6.1%"), ("0xcc8a…0457", "$162,353,196", "$221M", "-$410,092", "-0.3%")]
    out = []
    for i, (addr, val, vol, pnl, roi) in enumerate(rows):
        rank = (f'<span style="width: 24px; height: 24px; border-radius: 6px; background: {medals[i]}; color: #0d0f14; display: flex; align-items: center; justify-content: center; font-family: {MONO}; font-size: 12px; font-weight: 700">{i + 1}</span>'
                if i < 3 else f'<span style="width: 24px; text-align: center">{mono(str(i + 1), 13)}</span>')
        tone = "short" if pnl.startswith("-") else "long"
        out.append(f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-top: 1px solid var(--hair)"><span style="width: 28px">{rank}</span>'
                   f'<span style="flex: 1; min-width: 0; display: flex; flex-direction: column">{mono(addr, 14, 700)}{mono(val, 12, 400)}{cap("Vol " + vol)}</span>'
                   f'<span style="text-align: right; display: flex; flex-direction: column">{mono(pnl, 14, 600, "var(--" + tone + ")")}{mono(roi, 12, 500, "var(--" + tone + ")")}</span></div>')
    lst = (f'<div style="padding: 10px 16px 0"><div style="display: flex; padding: 0 0 6px"><span style="width: 38px">{cap("Rank")}</span>{cap("Trader · Account Value")}<span style="flex: 1"></span>{cap("PNL (30D) ↓")}</div>'
           + "".join(out) + f'<div style="padding: 12px 0">{cap("Excludes accounts with less than 100k USDC account value.")}</div></div>')
    return explore_head("Leaderboard") + head + lst






def fees_screen():
    rates = card(imp("Segmented", "100%,38px", items="Perps,Spot", selected="Perps")
                 + '<div style="display: flex; align-items: stretch">'
                 + f'<div style="flex: 1; display: flex; flex-direction: column; gap: 2px">{cap("Your taker fee")}{mono("0.0450%", 20, 700)}<span style="font-family: {MONO}; font-size: 11px; color: var(--text-3); text-decoration: line-through">0.0450%</span></div>'
                 + '<div style="width: 1px; background: var(--hair); margin: 0 14px"></div>'
                 + f'<div style="flex: 1; display: flex; flex-direction: column; gap: 2px">{cap("Your maker fee")}{mono("0.0150%", 20, 700, "var(--long)")}<span style="font-family: {MONO}; font-size: 11px; color: var(--text-3); text-decoration: line-through">0.0150%</span></div></div>')
    vol = card(f'<span style="font-size: 14px; font-weight: 700">14D Volume</span><div style="display: flex; justify-content: space-between; align-items: center">{mono("$1,284,330", 24, 700)}{imp("Tag", "50px,18px", label="Tier 1", tone="accent")}</div>'
               '<div style="height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden"><div style="width: 26%; height: 100%; background: var(--primary)"></div></div>'
               f'{cap("$3,715,670 more volume to reach Tier 2")}')
    disc = card(row_kv("Volume tier", "Tier 1") + row_kv("HYPE staking", "0%") + row_kv("Referral code", "4%"), 14, 0)
    tiers = [("0", "< $5M", "0.045%", "0.015%"), ("1", "> $5M", "0.040%", "0.012%"), ("2", "> $25M", "0.035%", "0.008%"), ("3", "> $100M", "0.030%", "0.004%")]
    table = ('<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">'
             + f'<div style="display: grid; grid-template-columns: 1fr 1.4fr 1fr 1fr; padding: 8px 12px; background: var(--surface-2)">{cap("Tier")}{cap("14d Volume")}{cap("Taker")}{cap("Maker")}</div>'
             + "".join(f'<div style="display: grid; grid-template-columns: 1fr 1.4fr 1fr 1fr; padding: 10px 12px; border-top: 1px solid var(--hair); font-family: {MONO}; font-size: 12px">'
                       f'<span>{t}{" · You" if t == "1" else ""}</span><span>{v}</span><span>{tk}</span><span>{mk}</span></div>' for t, v, tk, mk in tiers) + "</div>")

    def sec(title, inner):
        return f'<div style="display: flex; flex-direction: column; gap: 8px"><span style="font-size: 14px; font-weight: 600; color: var(--text-3)">{title}</span>{inner}</div>'
    return (back_header("Fees & Volume", PORTFOLIO)
            + f'<div style="padding: 4px 16px 0; display: flex; flex-direction: column; gap: 16px">{rates}{vol}{sec("Discounts applied", disc)}{sec("Perp fee schedule", table)}'
            + sec("Volume History", f'<div style="display: grid; grid-template-columns: 1.2fr 1fr 1fr 1fr">{cap("Date")}{cap("Exchange")}{cap("Maker")}{cap("Taker")}</div>'
                  + f'<div style="display: grid; grid-template-columns: 1.2fr 1fr 1fr 1fr; font-family: {MONO}; font-size: 12px"><span>10/24</span><span>$812K</span><span>$0</span><span>$12.4K</span></div>'
                  + cap("Dates are in UTC and exclude the current day.")) + "</div>")


def row_kv(label, value, tone="default"):
    return imp("Row", "100%,36px", label=label, value=value, tone=tone)


def referrals_screen():
    stats = "".join(card(f'{cap(k)}{mono(v, 24, 700)}', 14, 4) for k, v in [("Traders Referred", "3"), ("Rewards Earned", "$41.20"), ("Claimable Rewards", "$12.08")])
    ref = card(f'{mono("0x31ca…ec7a", 14, 700)}' + row_kv("Date Joined", "2026-09-12") + row_kv("Total Volume", "$214,330") + row_kv("Fees Paid", "$96.45") + row_kv("Your Rewards", "$9.64"), 14, 0)
    return (back_header("Referrals", PORTFOLIO)
            + '<div style="padding: 4px 16px 0; display: flex; flex-direction: column; gap: 12px"><span style="font-size: 14px; color: var(--muted-foreground)">Refer users to earn rewards.</span>'
            + '<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">' + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Enter Code")
            + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Create Code") + "</div>"
            + imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Claim Rewards") + stats
            + imp("LineTabs", "100%,30px", items="Referrals,Legacy Reward History", selected="Referrals") + ref + "</div>")


def vault_screen():
    def box(k, v, extra="", tone="foreground"):
        return f'<div style="padding: 12px; border-radius: 12px; background: var(--card); display: flex; flex-direction: column; gap: 2px">{cap(k)}<span style="display: flex; align-items: center; gap: 6px">{mono(v, 16, 700, "var(--" + tone + ")")}{extra}</span></div>'
    ident = (f'<div style="padding: 4px 16px 0; display: flex; align-items: center; gap: 12px">{coin("C", "#6b7280", 46)}<span style="display: flex; flex-direction: column; gap: 4px">'
             f'<span style="font-size: 20px; font-weight: 700">Crazy Franck</span><span style="display: flex; align-items: center; gap: 6px">{imp("Tag", "70px,18px", label="User Vault")}'
             f'<span style="font-size: 11px; color: var(--muted-foreground)">Led by 0x8401…8c46 · 421d old</span></span></span></div>')
    stats = ('<div style="padding: 10px 16px 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">'
             + box("TVL", "$143.26K") + box("Past Month Return", "20.71%", imp("Tag", "36px,18px", label="APR", tone="up"), "long")
             + box("Your Deposits", "$0.00") + box("All-time Earned", "$0.00", tone="long") + "</div>")
    about = ('<div style="margin: 10px 16px 0">' + card(imp("LineTabs", "100%,26px", size="sm", items="About,Vault Performance,Your Performance,Vault Details", selected="About")
             + f'{cap("Leader")}<span style="display: flex; align-items: center; gap: 6px">{mono("0x8401…8c46", 14, 600)}{icon("copy-outline", 13, "var(--muted-foreground)")}</span>'
             + '<span style="font-size: 14px">High leverage mean reversion strategy</span>'
             + cap("Only the leader can trade this vault’s funds. Vaults can lose value — past performance does not guarantee future returns."), 14, 8) + "</div>")
    chart = ('<div style="margin: 10px 16px 0">' + card(imp("Segmented", "100%,34px", items="Vault Performance,Your Performance", selected="Vault Performance")
             + f'<div style="display: flex; justify-content: space-between; align-items: flex-end"><span style="display: flex; flex-direction: column">{cap("PnL · 30D")}{mono("+$2,430.35", 22, 700, "var(--long)")}</span>'
             + imp("Segmented", "120px,30px", items="PnL,Value", selected="PnL") + "</div>"
             + '<svg viewBox="0 0 360 120" width="100%" height="120" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="vf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--long)" stop-opacity="0.3"></stop><stop offset="1" stop-color="var(--long)" stop-opacity="0"></stop></linearGradient></defs><path d="M0 90 L20 80 L40 70 L60 76 L80 62 L100 68 L120 100 L140 112 L160 70 L180 60 L200 40 L230 30 L260 24 L290 20 L310 34 L330 60 L345 80 L360 50 L360 120 L0 120 Z" fill="url(#vf)"></path>'
             + '<path d="M0 90 L20 80 L40 70 L60 76 L80 62 L100 68 L120 100 L140 112 L160 70 L180 60 L200 40 L230 30 L260 24 L290 20 L310 34 L330 60 L345 80 L360 50" fill="none" stroke="var(--long)" stroke-width="2"></path></svg>'
             + imp("Segmented", "100%,30px", items="24h,7D,30D,All", selected="30D"), 14, 10) + "</div>")
    tabs = '<div style="padding: 12px 16px 0">' + imp("LineTabs", "100%,30px", items="Balances (1),Positions (1),Open Orders (6),TWAP (0)", selected="Positions (1)") + "</div>"
    footer = ('<div style="position: absolute; left: 0; right: 0; bottom: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px 16px 34px; border-top: 1px solid var(--hair); background: var(--background)">'
              + imp("Button", "100%,48px", variant="surface", size="lg", full="{{ yes }}", label="Withdraw") + imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Deposit") + "</div>")
    return back_header("Vault", VAULTS, border=True) + ident + stats + about + chart + tabs, footer


def join_screen():
    # 现行 App screens/more/referrals/JoinScreen.tsx：邀请深链 /join/[code] 落地，Header 无分隔线、居中邀请卡
    inv = card('<span style="font-size: 22px; font-weight: 800">You are invited</span>'
               + f'<div style="display: flex; flex-direction: column; gap: 2px"><span style="font-size: 12px; color: var(--muted-foreground)">Referral code</span>{mono("SIGLA", 22, 600)}</div>'
               + '<span style="font-size: 14px; color: var(--muted-foreground)">Get a 4% fee discount.</span>'
               + link(REFERRALS, "Accept", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Accept")), 20, 14)
    return back_header("Referrals", REFERRALS) + f'<div style="position: absolute; left: 16px; right: 16px; top: 50%; transform: translateY(-50%)">{inv}</div>'


FILES = {
    MARKETS: screen("Markets", markets_screen(), tab="Markets"),
    MARKETS_OC: screen("Markets · Outcome", markets_screen(outcome=True), tab="Markets"),
    EARN: screen("Explore · Earn", earn_screen(), tab="Explore"),
    VAULTS: screen("Explore · Vaults", vaults_screen(), tab="Explore"),
    STAKING: screen("Explore · Staking", staking_screen(), tab="Explore"),
    LEADER: screen("Explore · Leaderboard", leaderboard_screen(), tab="Explore"),
    VAULT: screen("Vault", vault_screen()[0], tab=None, footer=vault_screen()[1]),
    FEES: screen("Fees & Volume", fees_screen(), tab=None),
    REFERRALS: screen("Referrals · 入口：/join 深链", referrals_screen(), tab=None),
    JOIN: screen("Referrals · Join · 入口：/join/{code} 邀请深链", join_screen(), tab=None),
}
for fn, html in FILES.items():
    open(f"{OUT}/{fn}", "w", encoding="utf-8").write(html)
print(len(FILES), "screens")
