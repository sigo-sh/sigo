"""交易功能区 13 屏（ADR-0193 第 2 阶段）。结构照 tag design-legacy-final 的 mobile 原型，部件用 Mobile kit，取值用设计系统 token。

文案与数字写成字面标记（画布上可直接改）；屏间跳转用 <a href> 覆盖层（kit 组件内是 <button>，会吞掉外层链接的点击）。
用法：python3 -I gen_trade.py <canvas project 目录>
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mobile_common import *  # noqa: E402,F403

OUT = sys.argv[1]

PERP = "mobile-trade-perp.dc.html"
SPOT = "mobile-trade-spot.dc.html"
OUTC = "mobile-trade-outcome.dc.html"
CHART = "mobile-chart.dc.html"
PICKER = "mobile-trade-perp-sheet-market-picker.dc.html"
S_CLOSE = "mobile-trade-perp-sheet-close.dc.html"
S_REV = "mobile-trade-perp-sheet-reverse.dc.html"
S_MARGIN = "mobile-trade-perp-sheet-margin.dc.html"
S_TPSL = "mobile-trade-perp-sheet-tpsl.dc.html"
S_CLOSEALL = "mobile-trade-perp-sheet-close-all.dc.html"
HISTORY = "mobile-history.dc.html"
S_SETTINGS = "mobile-trade-perp-sheet-settings.dc.html"


def market_tabs(active):
    # 现行 App：Perps / Spot / Outcome，16px（选中 800 / 未选 600），下划线 primary
    tabs = [("Perps", PERP), ("Spot", SPOT), ("Outcome", OUTC)]
    out = []
    for label, href in tabs:
        on = label == active
        bar = ('<span style="position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 999px; background: var(--primary)"></span>' if on else "")
        out.append(f'<a href="{href}" style="position: relative; padding-bottom: 8.75px; text-decoration: none; font-size: 16px; line-height: 21px; '
                   f'font-weight: {800 if on else 600}; color: var({"--foreground" if on else "--text-3"})">{label}{bar}</a>')
    return ('<nav aria-label="Market type" style="display: flex; gap: 21px; border-bottom: 1px solid var(--hair)">' + "".join(out) + "</nav>")


def pair_header(pair, tag, change, right=True, change_tone="long"):
    icons = ""
    if right:
        icons = ('<div style="display: flex; margin: -6px -8px 0 0">'
                 + link(CHART, "Chart", imp("IconButton", "36px,36px", icon="tab-trade", size="36", tone="strong", label="Chart"))
                 + link(S_SETTINGS, "Trade settings", imp("IconButton", "36px,36px", icon="ellipsis-horizontal", size="36", tone="strong", label="Trade settings")) + "</div>")
    head = (f'<div style="display: flex; flex-direction: column; gap: 2px"><span style="display: flex; align-items: center; gap: 6px">'
            f'<span style="font-size: 18px; line-height: 23px; font-weight: 800; letter-spacing: -0.02em">{pair}</span>'
            f'{imp("Tag", "40px,18px", label=tag)}{icon("chevron-down", 16)}</span>'
            f'<span style="font-family: {MONO}; font-size: 12px; font-weight: 600; color: var(--{change_tone})">{change}</span></div>')
    return (f'<div style="display: flex; align-items: flex-start; justify-content: space-between">'
            f'{link(PICKER, "Choose market", head)}{icons}</div>')


# 现行 App：数量按币数，买卖各 7 档
ASKS = [("102,444.5", "0.00147", 12), ("102,443.5", "0.00035", 6), ("102,442.5", "0.01568", 30), ("102,440.0", "0.00014", 4), ("102,439.5", "0.00480", 18), ("102,439.0", "0.30000", 100), ("102,438.5", "0.00025", 5)]
BIDS = [("102,438.0", "0.30025", 100), ("102,437.5", "0.00014", 4), ("102,437.0", "0.00014", 4), ("102,434.5", "0.00497", 18), ("102,433.5", "0.00479", 17), ("102,432.5", "0.00035", 6), ("102,431.0", "0.01978", 30)]


def book_rows(rows, color, wash):
    return "".join(
        f'<div style="position: relative; display: flex; justify-content: space-between; height: 22px; align-items: center; padding: 0 3px; font-family: {MONO}; font-size: 12px">'
        f'<span style="position: absolute; top: 1px; bottom: 1px; right: 0; width: {pct}%; background: var({wash})"></span>'
        f'<span style="position: relative; color: var({color})">{px}</span><span style="position: relative; color: var(--muted-foreground)">{sz}</span></div>'
        for px, sz, pct in rows)


def order_book(asks, bids, mid, spread, price_label="Price", qty_label="BTC", ratio=("50.6%", "49.4%", 50.6), funding=True, foot=True, unit_toggle=True, grouping="0.5"):
    fund = (f'<div style="margin-bottom: 8px"><div style="font-size: 11px; line-height: 14px; color: var(--muted-foreground)">Funding / Countdown</div>'
            f'<div style="font-family: {MONO}; font-size: 12px; font-weight: 600; color: var(--long); white-space: nowrap; margin-top: 1px">+0.0120% <span style="color: var(--text-3)">/ 03:18:28</span></div></div>') if funding else ""
    qty_head = (f'<span style="display: inline-flex; align-items: center; gap: 2px">{qty_label}{icon("swap-horizontal", 11, "var(--text-3)")}</span>' if unit_toggle else qty_label)
    foot_html = ""
    if foot:
        foot_html = (f'<div style="padding-top: 10px; display: flex; flex-direction: column; gap: 6px">'
                     f'<div style="display: flex; align-items: center; gap: 6px; font-family: {MONO}; font-size: 12px; font-weight: 700">'
                     f'<span style="color: var(--long)">{ratio[0]}</span><span style="flex: 1; display: flex; height: 5px; border-radius: 4px; overflow: hidden">'
                     f'<span style="width: {ratio[2]}%; background: var(--long)"></span><span style="flex: 1; background: var(--short)"></span></span>'
                     f'<span style="color: var(--short)">{ratio[1]}</span></div>'
                     f'<div>{imp("Chip", "100%,27px", label=grouping)}</div></div>')
    return (f'<div style="width: 152px; flex-shrink: 0; display: flex; flex-direction: column">{fund}'
            f'<div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 12px; font-weight: 600; color: var(--text-3)"><span>{price_label}</span>{qty_head}</div>'
            f'{book_rows(asks, "--short", "--short-wash")}'
            f'<div style="display: flex; align-items: baseline; justify-content: space-between; padding: 5px 3px; margin: 3px 0; border-top: 1px solid var(--hair); border-bottom: 1px solid var(--hair)">'
            f'<span aria-label="Last price" style="font-family: {MONO}; font-size: 16px; font-weight: 700; color: {{{{ tickColor }}}}">{mid}</span><span style="font-family: {MONO}; font-size: 12px; color: var(--text-3)">{spread}</span></div>'
            f'{book_rows(bids, "--long", "--long-wash")}{foot_html}</div>')


def submit(label, sub=None, variant="up"):
    """开通交易前显示 Enable trading（accent），开通后显示下单按钮；由屏的 tradingEnabled 调节项切换。"""
    attrs = {"sub": sub} if sub else {}
    return ('<sc-if value="{{ enabled }}" hint-placeholder-val="{{ true }}">'
            + imp("Button", "100%,56px", variant=variant, size="xl", full="{{ yes }}", label=label, **attrs) + "</sc-if>"
            + '<sc-if value="{{ notEnabled }}" hint-placeholder-val="{{ false }}">'
            + imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Enable trading") + "</sc-if>")


def order_type(label):
    return (f'<div style="height: 40px; border-radius: 8px; background: var(--surface-2); display: flex; align-items: center; justify-content: space-between; padding: 0 12px">'
            f'{icon("information-circle-outline", 15, "var(--text-3)")}<span style="font-size: 14px; font-weight: 700">{label}</span>{icon("chevron-down", 15)}</div>')


def avail_row(value="$18,962.11"):
    return (f'<div style="display: flex; justify-content: space-between; align-items: center; padding: 0 2px; font-size: 12px"><span style="color: var(--text-3)">Available</span>'
            f'<span style="display: flex; align-items: center; gap: 5px; font-family: {MONO}">{value} {icon("swap-horizontal", 13, "var(--primary)")}</span></div>')


def order_form(kind):
    if kind == "perp":
        # 现行 App：Cross / 20× → Long / Short → 订单类型 → 价格 + Best → 数量（BTC）→ 滑杆 → Available → Reduce only / GTC → Take Profit / Stop Loss → Margin / Liq. Price
        pills = ('<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px">'
                 + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Cross")
                 + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="20×") + "</div>")
        price = ('<div style="display: flex; gap: 6px"><div style="flex: 1; min-width: 0">' + imp("Field", "100%,48px", size="ticket", label="Price", value="102,438.5")
                 + '</div>' + imp("Button", "56px,48px", variant="surface", size="lg", label="Best") + "</div>")
        opts = ('<div style="display: flex; align-items: center; justify-content: space-between; padding: 0 2px">'
                + imp("Checkbox", "110px,14px", size="sm", label="Reduce only")
                + f'<span style="display: flex; align-items: center; gap: 3px; font-size: 12px; color: var(--text-3)">GTC{icon("chevron-down", 13, "var(--text-3)")}</span></div>'
                + '<div style="padding: 0 2px">' + imp("Checkbox", "170px,14px", size="sm", label="Take Profit / Stop Loss") + "</div>")
        summary = ('<div style="display: flex; flex-direction: column; gap: 4px; padding: 0 2px">' + kv("Margin", "$100.00") + kv("Liq. Price", "97,828.8", info=True) + "</div>")
        return ('<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 9px">'
                + pills + imp("SideToggle", "100%,40px", side="buy", buy_label="Long", sell_label="Short") + order_type("Limit") + price
                + imp("Field", "100%,48px", size="ticket", label="Qty", value="0.0195", unit="BTC") + imp("PercentSlider", "100%,21px", value="0")
                + avail_row() + opts + summary + submit("Place Order", "≈ 0.0195 BTC") + "</div>")
    # 现货：订单类型（默认 Market）→ Buy / Sell → 数量 → 滑杆 → Available → Order Value / Est. Entry / Fees；无 Reduce only、无 TP/SL
    summary = ('<div style="display: flex; flex-direction: column; gap: 4px; padding: 0 2px">'
               + kv("Order Value", "$2,000.00") + kv("Est. Entry", "102,438.5") + kv("Fees", "0.070% / 0.040%", info=True) + "</div>")
    return ('<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 9px">'
            + order_type("Market") + imp("SideToggle", "100%,40px", side="buy", buy_label="Buy", sell_label="Sell")
            + imp("Field", "100%,48px", size="ticket", label="Size", value="0.0195", unit="BTC") + imp("PercentSlider", "100%,21px", value="0")
            + avail_row() + summary + submit("Place Order", "≈ 0.0195 BTC") + "</div>")


POSITIONS = [
    ("BTC-USDC", "Long", "up", "Isolated 20×", "+$1,367.22", "+66.90%", "long", [("Size (BTC)", "0.412"), ("Margin", "$2,044"), ("Funding", "-$12.84"), ("Entry Price", "$99,120.0"), ("Mark Price", "$102,438.5"), ("Liq. Price", "$95,180.4")], "$112,000.0 / —"),
    ("SOL-USDC", "Short", "down", "Cross 10×", "+$248.52", "+30.44%", "long", [("Size (SOL)", "38.0"), ("Margin", "$817"), ("Funding", "+$3.17"), ("Entry Price", "$221.40"), ("Mark Price", "$214.86"), ("Liq. Price", "$248.10")], None),
]


def position_card(p, last=False):
    sym, side, tone, mode, pnl, roe, pnl_tone, cells, tpsl = p
    grid = "".join(
        f'<div style="text-align: {"right" if i % 3 == 2 else "left"}; display: flex; flex-direction: column; gap: 1px">'
        f'<span style="font-size: 12px; line-height: 16px; color: var(--text-3)">{k}</span>'
        f'<span style="font-family: {MONO}; font-size: 12px; font-weight: 600; color: var({"--short" if k == "Liq. Price" or v.startswith("-") else ("--long" if k == "Funding" else "--foreground")})">{v}</span></div>'
        for i, (k, v) in enumerate(cells))
    tp = (f'<div style="grid-column: span 3; display: flex; align-items: center; gap: 6px; font-size: 12px"><span style="color: var(--text-3)">TP/SL</span>'
          f'<span style="font-family: {MONO}; font-weight: 600; color: var(--long)">{tpsl}</span></div>') if tpsl else ""
    btns = ('<div style="display: flex; gap: 8px; margin-top: 13px">'
            + link(S_CLOSE, "Close position", imp("CardButton", "100%,40px", label="Close"), "flex: 1")
            + link(S_REV, "Reverse position", imp("CardButton", "100%,40px", label="Reverse"), "flex: 1")
            + link(S_TPSL, "Set TP/SL", imp("CardButton", "100%,40px", label="TP/SL"), "flex: 1") + "</div>")
    margin_link = (f'<a href="{S_MARGIN}" aria-label="Adjust margin" style="position: absolute; left: 33%; top: 30px; width: 33%; height: 36px"></a>')
    return (f'<div style="position: relative; padding: 14px 0; {"" if last else "border-bottom: 1px solid var(--hair)"}">'
            f'<div style="display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 12px">'
            f'<div style="display: flex; flex-direction: column; gap: 3px"><span style="font-size: 16px; line-height: 21px; font-weight: 700">{sym}</span>'
            f'<span style="display: flex; gap: 5px">{imp("Tag", "40px,18px", label=side, tone=tone)}{imp("Tag", "70px,18px", label=mode)}</span></div>'
            f'<div style="text-align: right"><div style="font-family: {MONO}; font-size: 18px; font-weight: 700; color: var(--{pnl_tone})">{pnl}</div>'
            f'<div style="font-size: 12px"><span style="font-family: {MONO}; font-weight: 600; color: var(--{pnl_tone})">{roe}</span> <span style="color: var(--text-3)">ROE</span></div></div></div>'
            f'<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 10px">{grid}{tp}</div>{margin_link}{btns}</div>')


def tabs_head(tabs):
    return ('<div style="display: flex; align-items: flex-end; gap: 8px"><div style="flex: 1; min-width: 0">'
            + imp("LineTabs", "100%,30px", items=tabs, selected=tabs.split(",")[0]) + "</div>"
            + link(HISTORY, "Order history", imp("IconButton", "32px,32px", icon="time-outline", size="32", tone="muted", label="Order history"), "margin-bottom: 4px") + "</div>")


def positions_block():
    bar = ('<div style="display: flex; align-items: center; justify-content: space-between; margin-top: 12px">'
           + imp("Checkbox", "150px,14px", size="sm", label="Hide other markets")
           + link(S_CLOSEALL, "Close all positions", imp("Button", "80px,32px", variant="surface", size="sm", label="Close All")) + "</div>")
    body = "".join(position_card(p, i == len(POSITIONS) - 1) for i, p in enumerate(POSITIONS))
    return f'<div style="padding: 14px 16px 0">{tabs_head("Positions (2),Open Orders (3),Strategy (2)")}{bar}{body}</div>'


def balances_block():
    # 现行 App 现货页底部：Balances / Open Orders / Strategy
    rows = [("USDC", "18,962.11", "$18,962.11"), ("BTC", "0.0412", "$4,220.47"), ("HYPE", "240.00", "$9,154.08")]
    body = "".join(
        f'<div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--hair)">'
        f'<span style="font-size: 14px; font-weight: 700">{c}</span><span style="text-align: right; font-family: {MONO}"><span style="display: block; font-size: 14px; font-weight: 600">{amt}</span>'
        f'<span style="font-size: 12px; color: var(--muted-foreground)">{usd}</span></span></div>' for c, amt, usd in rows)
    return f'<div style="padding: 14px 16px 0">{tabs_head("Balances,Open Orders (0),Strategy (0)")}{body}</div>'


def trade_screen(kind):
    if kind == "perp":
        top = (f'<div style="padding: 54px 16px 4px; display: flex; flex-direction: column; gap: 12px">{market_tabs("Perps")}'
               f'{pair_header("BTC-USDC", "Perps", "+2,437.5 / +2.41%")}</div>')
        main = (f'<div style="display: flex; gap: 12px; padding: 4px 16px 0">{order_book(ASKS, BIDS, "102,438.5", "0.1 bps")}{order_form("perp")}</div>')
        return top + main + positions_block()
    top = (f'<div style="padding: 54px 16px 4px; display: flex; flex-direction: column; gap: 12px">{market_tabs("Spot")}'
           f'{pair_header("BTC/USDC", "Spot", "+2,437.5 / +2.41%")}</div>')
    main = (f'<div style="display: flex; gap: 12px; padding: 4px 16px 0">'
            f'{order_book(ASKS[2:], BIDS[:5], "102,438.5", "0.1 bps", funding=False, ratio=("34.1%", "65.9%", 34.1), grouping="0.01")}{order_form("spot")}</div>')
    return top + main + balances_block()


def outcome_screen():
    # 现行 App：标题 + Convert / 图表；右栏 Yes/No → 24h Vol / Open interest → Limit/Market → Buy/Sell → Price(¢) + Mid → Shares → 滑杆 → Available / GTC → Total cost / Fee / To win
    head = (f'<div style="padding: 54px 16px 4px; display: flex; flex-direction: column; gap: 12px">{market_tabs("Outcome")}'
            f'<div style="display: flex; align-items: flex-start; gap: 8px">'
            + link(PICKER, "Choose market",
                   f'<div style="display: flex; flex-direction: column; gap: 4px"><span style="display: flex; align-items: center; gap: 4px; font-size: 14px; line-height: 18px; font-weight: 700">BTC above 64,500 in next 15m?{icon("chevron-down", 15)}</span>'
                   f'<span style="display: flex; align-items: center; gap: 8px">{imp("Tag", "60px,18px", label="Outcome")}<span style="font-family: {MONO}; font-size: 12px; font-weight: 600">52%</span>'
                   f'<span style="font-family: {MONO}; font-size: 12px; font-weight: 600; color: var(--long)">+2.1¢ / +4.21%</span></span></div>', "flex: 1; min-width: 0")
            + imp("Button", "70px,32px", variant="surface", size="sm", label="Convert")
            + link(CHART, "Chart", imp("IconButton", "32px,32px", icon="tab-trade", size="32", tone="strong", label="Chart")) + "</div></div>")
    asks = [("53.8¢", "123", 100), ("53.5¢", "622", 90), ("53.2¢", "545", 75), ("52.9¢", "117", 55), ("52.7¢", "859", 50), ("52.5¢", "361", 22), ("52.3¢", "292", 22)]
    bids = [("51.7¢", "778", 26), ("51.4¢", "54", 27), ("51.1¢", "522", 45), ("50.8¢", "48", 47), ("50.5¢", "404", 60), ("50.4¢", "149", 65), ("50.3¢", "309", 75)]
    book = order_book(asks, bids, "52.0¢", "0.6¢", qty_label="Shares", funding=False, unit_toggle=False, ratio=("51.2%", "48.8%", 51.2), grouping="0.001")
    form = ('<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 9px">'
            + imp("Segmented", "100%,38px", items="Yes 52¢,No 48¢", selected="Yes 52¢")
            + '<div style="display: flex; flex-direction: column; gap: 4px; padding: 0 2px">' + kv("24h Vol", "18.4K USDC") + kv("Open interest", "$52.4K") + "</div>"
            + imp("Segmented", "100%,38px", items="Limit,Market", selected="Limit")
            + imp("SideToggle", "100%,40px", side="buy", buy_label="Buy", sell_label="Sell")
            + '<div style="display: flex; gap: 6px"><div style="flex: 1; min-width: 0">' + imp("Field", "100%,48px", size="ticket", label="Price (¢)", value="52.0") + "</div>"
            + imp("Button", "72px,48px", variant="surface", size="lg", label="Mid 52.0") + "</div>"
            + imp("Field", "100%,48px", size="ticket", label="Shares", value="")
            + imp("PercentSlider", "100%,21px", value="0")
            + '<div style="display: flex; flex-direction: column; gap: 4px; padding: 0 2px">' + kv("Available", "18,962.11 USDC")
            + f'<div style="display: flex; justify-content: flex-end; align-items: center; gap: 3px; font-size: 12px; color: var(--muted-foreground)">GTC{icon("chevron-down", 13)}</div>'
            + kv("Total cost", "—") + kv("Fee", "0.12% / 0.09%") + kv("To win", "—") + "</div>"
            + submit("Place Order") + "</div>")
    oc_pos = (f'<div style="padding: 14px 0"><div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px">{coin("B", "#f7931a", 26)}<span style="font-size: 16px; font-weight: 700">BTC above 64,500 in next 15m?</span></div>'
              f'<div style="display: flex; justify-content: space-between; align-items: center">{imp("Tag", "36px,18px", label="Yes", tone="up")}'
              f'<span style="font-family: {MONO}; font-size: 16px; font-weight: 700; color: var(--long)">+$4.80 (+8.3%)</span></div></div>')
    pos = f'<div style="padding: 14px 16px 0">{tabs_head("Positions (1),Open Orders (0)")}{oc_pos}</div>'
    return head + f'<div style="display: flex; gap: 12px; padding: 4px 16px 0">{book}{form}</div>' + pos


def chart_screen():
    head = (f'<div style="padding: 54px 16px 0; display: flex; align-items: center; gap: 10px">'
            + link(PERP, "Back", imp("IconButton", "36px,36px", icon="arrow-back", size="36", tone="strong", label="Back"), "margin-left: -9px")
            + f'{coin("B", "#f7931a", 26)}<span style="font-size: 18px; font-weight: 800">BTC-USDC</span>{imp("Tag", "36px,18px", label="Perp")}{icon("chevron-down", 15)}'
            + '<span style="flex: 1"></span>' + imp("IconButton", "36px,36px", icon="star", size="36", tone="muted", label="Favorite") + "</div>")
    stats = (f'<div style="display: flex; justify-content: space-between; padding: 14px 16px 0">'
             f'<div style="display: flex; flex-direction: column; gap: 2px"><span style="font-size: 12px; color: var(--muted-foreground)">Last price</span>'
             f'<span style="font-family: {MONO}; font-size: 30px; line-height: 36px; font-weight: 700; color: var(--long)">102,438.5</span>'
             f'<span style="font-family: {MONO}; font-size: 12px">$102,438.5 <span style="color: var(--long)">+2.41%</span></span>'
             f'<span style="font-size: 12px; color: var(--muted-foreground)">Mark <span style="font-family: {MONO}; color: var(--foreground)">102,428.3</span></span></div>'
             f'<div style="width: 170px; display: flex; flex-direction: column; gap: 2px">' + kv("24h high", "105,770.7") + kv("24h low", "100,277.4") + kv("24h vol (BTC)", "41.1K") + kv("24h vol (USD)", "$4.21B") + "</div></div>")
    periods = '<div style="padding: 14px 16px 0">' + imp("PillTabs", "100%,29px", size="md", items="5m,15m,1H,4H,1D,More", selected="15m") + "</div>"
    candles = []
    import math
    for i in range(40):
        o = 110 + 45 * math.sin(i / 5) + i * 1.6
        c = o + (10 if (i * 7) % 5 > 1 else -11)
        top_, bot = max(o, c), min(o, c)
        color = "--long-fill" if c > o else "--short-fill"
        candles.append(f'<span style="position: absolute; left: {6 + i * 8.6:.1f}px; bottom: {bot - 8:.1f}px; width: 1px; height: {top_ - bot + 16:.1f}px; background: var({color})"></span>'
                       f'<span style="position: absolute; left: {4 + i * 8.6:.1f}px; bottom: {bot:.1f}px; width: 5px; height: {max(top_ - bot, 2):.1f}px; background: var({color}); border-radius: 1px"></span>')
    vols = "".join(f'<span style="position: absolute; left: {4 + i * 8.6:.1f}px; bottom: 0; width: 5px; height: {6 + (i * 13) % 22}px; background: var(--surface-hi)"></span>' for i in range(40))
    chart = (f'<div style="padding: 10px 16px 0; font-family: {MONO}; font-size: 11px; color: var(--muted-foreground)">O <span style="color: var(--long)">102,312</span> H <span style="color: var(--long)">102,541</span> L <span style="color: var(--long)">102,261</span> C <span style="color: var(--long)">102,438</span></div>'
             f'<div role="img" aria-label="Price chart (15m)" style="position: relative; height: 290px; margin: 6px 16px 0; border-bottom: 1px solid var(--hair)">'
             + "".join(candles) + f'<div style="position: absolute; left: 0; right: 0; bottom: 0; height: 30px">{vols}</div>'
             + f'<span style="position: absolute; right: 0; top: 62px; padding: 1px 4px; border-radius: 3px; background: var(--long-fill); color: var(--on-fill); font-family: {MONO}; font-size: 11px">102,438.5</span></div>'
             + f'<div style="padding: 8px 16px 0; font-family: {MONO}; font-size: 12px; color: var(--muted-foreground); display: flex; gap: 12px"><span>MA</span><span>EMA</span><span>BOLL</span><span style="color: var(--foreground)">VOLUME</span><span>MACD</span><span>STOCH</span><span>RSI</span></div>'
             + '<div style="padding: 4px 16px 0; font-size: 12px; color: var(--text-3)">Drag chart to inspect · 15m</div>')
    book = ('<div style="padding: 16px 16px 0">' + imp("LineTabs", "100%,30px", items="Order book,Recent trades,Funding", selected="Order book")
            + f'<div style="display: flex; justify-content: space-between; padding: 10px 3px 6px; font-size: 12px; color: var(--text-3)"><span>Price (USD)</span><span>Quantity (BTC)</span></div>'
            + book_rows([("102,450.5", "0.00061", 100), ("102,449.0", "0.00147", 80), ("102,444.5", "0.00035", 75)], "--short", "--short-wash") + "</div>")
    footer = ('<div style="position: absolute; left: 0; right: 0; bottom: 0; padding: 12px 16px 34px; background: var(--background); border-top: 1px solid var(--hair); display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px">'
              + link(PERP, "Buy / Long", imp("Button", "100%,48px", variant="up", size="lg", full="{{ yes }}", label="Buy / Long"))
              + link(PERP, "Sell / Short", imp("Button", "100%,48px", variant="down", size="lg", full="{{ yes }}", label="Sell / Short")) + "</div>")
    return head + stats + periods + chart + book, footer


def settings_body():
    # 现行 App 的 Trade settings sheet（模拟器实测，2026-10-25）
    def cap(t):
        return f'<div style="font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-3); padding-top: 4px">{t}</div>'

    def mode(label, sub, on):
        tick = icon("checkmark", 18, "var(--foreground)") if on else ""
        return (f'<div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 2px; border-bottom: 1px solid var(--hair)">'
                f'<div><div style="font-size: 16px; font-weight: 700">{label}</div><div style="font-size: 12px; color: var(--text-3); margin-top: 3px">{sub}</div></div>{tick}</div>')

    def tog(label, sub, on):
        s = f'<div style="font-size: 12px; color: var(--text-3); margin-top: 3px">{sub}</div>' if sub else ""
        return (f'<div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 2px">'
                f'<div><div style="font-size: 16px; font-weight: 600">{label}</div>{s}</div>{imp("Toggle", "40px,24px", on="{{ yes }}" if on else "{{ no }}", label=label)}</div>')
    slip = (f'<div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 2px">'
            f'<div><div style="font-size: 16px; font-weight: 600">Max slippage</div><div style="font-size: 12px; color: var(--text-3); margin-top: 3px">Market orders from the order form only</div></div>'
            f'<span style="padding: 7px 10px; border-radius: 8px; background: var(--surface-2); font-family: {MONO}; font-size: 14px; font-weight: 600">8.00 <span style="color: var(--text-3)">%</span></span></div>')
    return (cap("Order entry mode")
            + "<div>" + mode("Single button", "Select Buy / Long or Sell / Short, then place the order", True) + mode("Dual buttons", "Submit directly with Buy / Long or Sell / Short", False) + "</div>"
            + cap("Confirmations") + "<div>" + tog("Order confirmation", "", True) + tog("Market close", "", True) + tog("Reverse position", "", True) + tog("Hold to close all positions", "", False) + "</div>"
            + cap("Slippage") + slip
            + cap("Network") + tog("Transaction Delay Protection", "Reject trading actions not accepted by the exchange within 15 seconds", True)
            + cap("Trading") + tog("Spot Dusting", "", True)
            + cap("Interface") + tog("Display Verbose Errors", "Show sanitized technical details for signing and funding failures", False))


def picker_body():
    rows = [("B", "#f7931a", "BTC", "-USDC", "50x", "$4.21B", "102,438.5", "+2.41%", "long", True, PERP),
            ("E", "#627eea", "ETH", "-USDC", "50x", "$2.05B", "3,884.2", "+3.18%", "long", False, PERP),
            ("S", "#14f195", "SOL", "-USDC", "50x", "$1.42B", "214.86", "-1.42%", "short", False, PERP),
            ("HY", "#2bd4a3", "HYPE", "-USDC", "20x", "$1.31B", "38.142", "+8.73%", "long", True, PERP),
            ("X", "#23292f", "XRP", "-USDC", "25x", "$640.00M", "2.482", "+4.06%", "long", False, PERP),
            ("HY", "#2bd4a3", "HYPE", "/USDC", "Spot", "$412.00M", "38.142", "+8.73%", "long", False, SPOT)]
    out = []
    for letter, color, base, quote, lev, vol, px, chg, tone, fav, href in rows:
        star = icon("star", 18, "var(--warning)" if fav else "var(--text-3)")
        row = (f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--hair)">{star}{coin(letter, color, 30)}'
               f'<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px"><span style="display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 700">{base}<span style="font-weight: 500; color: var(--muted-foreground)">{quote}</span>{imp("Tag", "34px,18px", label=lev)}</span>'
               f'<span style="font-family: {MONO}; font-size: 12px; color: var(--muted-foreground)">Vol {vol}</span></div>'
               f'<div style="text-align: right; font-family: {MONO}"><div style="font-size: 16px; font-weight: 600">{px}</div><div style="font-size: 12px; font-weight: 600; color: var(--{tone})">{chg}</div></div></div>')
        out.append(link(href, f"Trade {base}{quote}", row))
    return (imp("SearchField", "100%,44px", placeholder="Search markets")
            + imp("LineTabs", "100%,30px", items="Favorites,All,Crypto,TradFi,Spot,Outcome", selected="All", size="lg")
            + f'<div style="display: flex; justify-content: space-between; font-size: 12px; color: var(--text-3)"><span>Name / Vol</span><span>Last price / 24h</span></div>'
            + '<div style="display: flex; flex-direction: column">' + "".join(out) + "</div>")


def pos_meta():
    return (f'<div style="display: flex; align-items: center; gap: 6px; font-size: 14px"><span style="font-weight: 600">BTC-USDC</span><span style="color: var(--text-3)">·</span>'
            f'<span style="color: var(--muted-foreground)">Isolated</span><span style="color: var(--text-3)">·</span><span style="color: var(--long)">Long</span>'
            f'<span style="color: var(--text-3)">·</span><span>20×</span></div>')


def row(label, value, sub="", tone="default"):
    extra = {"sub": sub} if sub else {}
    return imp("Row", "100%,36px", label=label, value=value, tone=tone, **extra)


def close_body():
    # 现行 App positions/close/CloseSheet.tsx：模式下拉（Market / Limit / Chase，默认 Market）
    mode = ('<div style="display: flex; gap: 8px"><div style="flex: 1; min-width: 0">' + imp("Field", "100%,52px", label="Market", value="") + "</div>"
            + f'<div style="min-width: 108px; height: 52px; border-radius: 12px; background: var(--surface-2); display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 14px; font-size: 14px; font-weight: 700">Market{icon("chevron-down", 15)}</div></div>')
    return (pos_meta() + "<div>" + row("Entry price", "99,120.0", "USDC") + row("Mark price", "102,438.5", "USDC") + "</div>"
            + mode + imp("Field", "100%,52px", label="Close size", value="0.412", unit="BTC") + imp("PercentSlider", "100%,21px", value="100")
            + "<div>" + row("Close size", "0.412 BTC") + row("Estimated PnL", "+1,367.22", "USDC", "long") + "</div>"
            + link(PERP, "Market close", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Market close")))


def coin_card(side, tone, mode):
    return (f'<div style="display: flex; align-items: center; gap: 10px; padding: 14px; border-radius: var(--rad-card); background: var(--surface-2)">{coin("B", "#f7931a", 30)}'
            f'<span style="flex: 1; display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700">BTC-USDC{imp("Tag", "40px,18px", label=side, tone=tone)}{imp("Tag", "70px,18px", label=mode)}</span>'
            f'<span style="font-family: {MONO}; font-size: 14px; font-weight: 600">0.412 BTC</span></div>')


def reverse_body():
    # 现行 App positions/reverse/ReverseSheet.tsx：当前仓位卡 → 箭头 → 反手后仓位卡
    return (coin_card("Long", "up", "20× Isolated")
            + f'<div style="display: flex; justify-content: center">{icon("chevron-down", 18)}</div>'
            + coin_card("Short", "down", "20× Isolated")
            + '<div style="font-size: 12px; line-height: 16px; color: var(--muted-foreground)">Reversal can fail if margin is insufficient. Price movement, order-size limits, and slippage may make the resulting position differ from the estimate; a complete reversal is not guaranteed.</div>'
            + f'<div style="display: flex; align-items: center; justify-content: space-between"><span style="font-size: 14px">Don’t show again</span>{imp("Toggle", "40px,24px", on="{{ no }}", label="Don’t show again")}</div>'
            + link(PERP, "Confirm reverse", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Confirm reverse")))


def margin_body():
    # 现行 App positions/margin/MarginAdjustSheet.tsx
    return (pos_meta() + "<div>" + row("Position margin", "2,043.70 → 2,543.70", "USDC") + row("Est. liquidation price", "95,180.4 → 94,012.6", tone="long") + "</div>"
            + imp("LineTabs", "100%,30px", items="Add margin,Remove margin", selected="Add margin")
            + imp("Field", "100%,52px", label="Enter amount", value="500", unit="USDC") + imp("PercentSlider", "100%,21px", value="3")
            + f'<div style="display: flex; justify-content: space-between; font-size: 12px"><span style="color: var(--muted-foreground)">Maximum addable</span><span style="font-family: {MONO}; font-weight: 600">18,962.11 USDC</span></div>'
            + link(PERP, "Confirm", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Confirm")))


def tpsl_body():
    # 现行 App positions/tpsl/PositionTpslSheetView.tsx：Entire position / Fixed size，两腿（Trigger price + ROE），无 Trailing
    def leg(title, trigger, roe, note, tone, minus=False):
        roe_field = imp("Field", "100%,46px", size="sm", label="ROE", value=roe, unit="%")
        if minus:
            roe_field = f'<div style="position: relative">{roe_field}<span style="position: absolute; left: 6px; top: 22px; font-family: {MONO}; font-size: 14px; color: var(--muted-foreground)">−</span></div>'
        return (f'<div style="display: flex; align-items: center; gap: 4px; font-size: 14px; font-weight: 700">{title}{icon("chevron-down", 14)}</div>'
                + '<div style="display: flex; gap: 8px"><div style="flex: 1.5; min-width: 0">' + imp("Field", "100%,46px", size="sm", label="Trigger price", value=trigger) + "</div>"
                + f'<div style="flex: 1; min-width: 0">{roe_field}</div></div>'
                + imp("PercentSlider", "100%,21px", value="25", tone=tone)
                + f'<div style="font-size: 12px; line-height: 16px; color: var(--muted-foreground)">{note}</div>')
    stats = ('<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px">'
             + "".join(f'<div style="display: flex; flex-direction: column; gap: 2px"><span style="font-size: 12px; color: var(--text-3)">{k}</span><span style="font-family: {MONO}; font-size: 14px; font-weight: 600">{v}</span></div>'
                       for k, v in [("Size", "0.412 BTC"), ("Entry price", "99,120.0"), ("Mark price", "102,438.5")]) + "</div>")
    return (pos_meta() + stats + imp("LineTabs", "100%,30px", items="Entire position,Fixed size", selected="Entire position")
            + '<div style="font-size: 14px; color: var(--muted-foreground)">Close the entire <b style="color: var(--foreground)">0.412 BTC</b> position after the trigger.</div>'
            + leg("Market Take profit", "107,560.4", "25", "Mark price ≥ 107,560.4 USDC triggers a market close. Estimated profit: +1,836.73 USDC (25%).", "long")
            + '<div style="height: 1px; background: var(--hair)"></div>'
            + leg("Market Stop loss", "97,316.6", "25", "Mark price ≤ 97,316.6 USDC triggers a market close. Estimated loss: −1,836.73 USDC (−25%).", "short", minus=True)
            + link(PERP, "Confirm TP/SL", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Confirm TP/SL")))


def close_all_body():
    # 现行 App positions/close/CloseAllSheet.tsx；Trade settings 开「Hold to close all positions」时按钮换 HoldButton「Hold to Market Close」
    rows = [("B", "#f7931a", "BTC-USDC", "Long", "up", "20×", "0.412 BTC"), ("S", "#14f195", "SOL-USDC", "Short", "down", "10×", "38 SOL"), ("HY", "#2bd4a3", "HYPE-USDC", "Long", "up", "5×", "240 HYPE")]
    cards = "".join(
        f'<div style="display: flex; align-items: center; gap: 10px; padding: 14px; border-radius: var(--rad-card); background: var(--surface-2)">{coin(l, c, 30)}'
        f'<span style="flex: 1; display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700">{sym}{imp("Tag", "40px,18px", label=side, tone=t)}{imp("Tag", "30px,18px", label=lev)}</span>'
        f'<span style="text-align: right"><span style="display: block; font-size: 12px; color: var(--text-3)">Size</span><span style="font-family: {MONO}; font-size: 14px; font-weight: 600">{size}</span></span></div>'
        for l, c, sym, side, t, lev, size in rows)
    return ('<div style="font-size: 14px; font-weight: 600; color: var(--muted-foreground)">Close all 3 positions at market?</div>'
            + f'<div style="display: flex; flex-direction: column; gap: 8px">{cards}</div>'
            + imp("Callout", "100%,52px", tone="short", title="", body="Market closes may cause price impact. Review the positions before continuing.")
            + link(PERP, "Close all", imp("Button", "100%,56px", variant="down", size="xl", full="{{ yes }}", label="Close all")))


def history_screen():
    head = ('<div style="padding: 54px 18px 0; display: flex; align-items: center; gap: 10px">'
            + link(PERP, "Back", imp("IconButton", "36px,36px", icon="arrow-back", size="36", tone="strong", label="Back"), "margin-left: -9px")
            + '<h1 style="margin: 0; font-size: 20px; line-height: 26px; font-weight: 700">History</h1></div>')
    tabs = '<div style="padding: 10px 16px 0">' + imp("LineTabs", "100%,30px", items="Open Orders,TWAP,Order History,Trade History,Funding", selected="Open Orders") + "</div>"
    filters = '<div style="display: flex; gap: 8px; padding: 12px 16px 0">' + imp("Chip", "90px,27px", label="All Types") + imp("Chip", "50px,27px", label="All") + imp("Chip", "90px,27px", label="All Pairs") + imp("Chip", "60px,27px", label="Sort") + "</div>"
    orders = [("ETH-USDC", "Short", "down", "Limit", "10×", "09/20/2026, 22:18:01", [("Price", "$4,010.0"), ("Size", "1 ETH"), ("Order Value", "$4,010.00"), ("Filled", "0%"), ("Reduce Only", "No"), ("Trigger Conditions", "N/A")]),
              ("BTC-USDC", "Long", "up", "Limit", "20×", "09/20/2026, 21:04:37", [("Price", "$99,000.0"), ("Size", "0.2 / 0.5 BTC"), ("Order Value", "$19,800.00"), ("Filled", "60%"), ("Reduce Only", "Yes"), ("Trigger Conditions", "N/A")]),
              ("ETH-USDC", "Long", "up", "Trailing Stop", "10×", "09/17/2026, 21:59:40", [("Price", "Market"), ("Size", "0.1 ETH"), ("Order Value", "$388.00"), ("Filled", "0%"), ("Reduce Only", "No"), ("Trigger Conditions", "Activate $2,000.0 / Retracement 10%")])]
    cards = []
    for sym, side, tone, otype, lev, ts, cells in orders:
        grid = "".join(f'<div style="text-align: {"right" if i % 3 == 2 else "left"}; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 12px; color: var(--text-3)">{k}</span>'
                       f'<span style="font-family: {MONO}; font-size: 12px; font-weight: 600">{v}</span></div>' for i, (k, v) in enumerate(cells))
        cards.append(f'<div style="padding: 16px 0; border-bottom: 1px solid var(--hair); display: flex; flex-direction: column; gap: 10px">'
                     f'<div style="display: flex; justify-content: space-between; align-items: flex-start"><div style="display: flex; flex-direction: column; gap: 4px"><span style="font-size: 16px; font-weight: 700">{sym}</span>'
                     f'<span style="display: flex; gap: 5px">{imp("Tag", "40px,18px", label=side, tone=tone)}{imp("Tag", "40px,18px", label=otype)}{imp("Tag", "30px,18px", label=lev)}</span></div>'
                     f'{imp("CardButton", "80px,32px", size="sm", tone="short", label="Cancel")}</div>'
                     f'<span style="font-family: {MONO}; font-size: 12px; color: var(--text-3)">{ts}</span>'
                     f'<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px">{grid}</div></div>')
    return head + tabs + filters + '<div style="padding: 4px 16px 0">' + "".join(cards) + "</div>"


FILES = {}
FILES[PERP] = screen("Trade · Perp", trade_screen("perp"), gate=True)
FILES[SPOT] = screen("Trade · Spot", trade_screen("spot"), gate=True)
FILES[OUTC] = screen("Trade · Outcome", outcome_screen(), gate=True)
body, foot = chart_screen()
FILES[CHART] = screen("Chart", body, tab=None, footer=foot)
FILES[PICKER] = sheet("Markets", PERP, picker_body(), PERP)
FILES[S_CLOSE] = sheet("Close position", PERP, close_body(), PERP)
FILES[S_REV] = sheet("Reverse position", PERP, reverse_body(), PERP)
FILES[S_MARGIN] = sheet("Adjust margin", PERP, margin_body(), PERP)
FILES[S_TPSL] = sheet("Take profit / Stop loss", PERP, tpsl_body(), PERP)
FILES[S_SETTINGS] = sheet("Trade settings", PERP, settings_body(), PERP)
FILES[S_CLOSEALL] = sheet("Close all positions", PERP, close_all_body(), PERP)
FILES[HISTORY] = screen("History", history_screen(), tab=None)

for fn, html in FILES.items():
    open(f"{OUT}/{fn}", "w", encoding="utf-8").write(html)
print(len(FILES), "screens")
