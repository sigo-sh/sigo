"""钱包与账户 + 新手引导功能区（ADR-0193 第 3 阶段）。结构与文案照 apps/mobile 现行实现（screens/account、screens/wallet、screens/transfer）。
旧稿的 Login（Privy）/ Link desktop / 通知列表不迁：现行 App 已无对应屏（Privy 已移除，引导 = SetupWalletSheet + LoginGate）。
助记词 / 私钥一律占位，不出现真实值。
用法：python3 -I gen_wallet.py <canvas project 目录>
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mobile_common import *  # noqa: E402,F403

OUT = sys.argv[1]
P = "mobile-portfolio.dc.html"
P_PERPS = "mobile-portfolio-perps.dc.html"
P_ASSETS = "mobile-portfolio-assets.dc.html"
TRANSFER = "mobile-portfolio-sheet-transfer.dc.html"
RECEIVE = "mobile-receive.dc.html"
DEPOSIT = "mobile-deposit.dc.html"
WITHDRAW = "mobile-withdraw.dc.html"
BACKUP_GATE = "mobile-wallet-backup.dc.html"
NOTIF = "mobile-notifications.dc.html"
ACCOUNTS = "mobile-accounts.dc.html"
ACCOUNT = "mobile-account-detail.dc.html"
ADD = "mobile-wallet-add.dc.html"
CREATE = "mobile-wallet-create.dc.html"
IMPORT = "mobile-wallet-import.dc.html"
WATCH = "mobile-wallet-watch.dc.html"
RESTORE = "mobile-wallet-restore.dc.html"
PREFS = "mobile-preferences.dc.html"
COLORS = "mobile-colors.dc.html"
BACKUP = "mobile-wallet-backup-recovery.dc.html"
CLOUD = "mobile-wallet-cloud-backup.dc.html"
PHRASE = "mobile-wallet-recovery-phrase.dc.html"
EXPORT = "mobile-wallet-export.dc.html"
RESET = "mobile-wallet-reset.dc.html"
SIGNED_OUT = "mobile-onboarding-signed-out.dc.html"
SETUP = "mobile-onboarding-sheet-setup.dc.html"
FEES = "mobile-fees.dc.html"
PERP = "mobile-trade-perp.dc.html"


def blockie(cells, fg, bg, size=36):
    """6×6 像素头像（对称 blockie 近似）；cells 为左 3 列的 0/1 串。"""
    rects = []
    for y in range(6):
        for x in range(3):
            if cells[y * 3 + x] == "1":
                for xx in {x, 5 - x}:
                    rects.append(f'<rect x="{xx}" y="{y}" width="1" height="1" fill="{fg}"></rect>')
    return (f'<svg viewBox="0 0 6 6" width="{size}" height="{size}" style="flex-shrink: 0; border-radius: 999px; background: {bg}" shape-rendering="crispEdges" aria-hidden="true">'
            + "".join(rects) + "</svg>")


ME = ("011100110001100011010000111110", "#2b1a1a", "#ef7f7a")      # Imported Account 1
ACC1 = ("010111000011001101010100101100", "#e98bd0", "#2c2240")    # Account 1


def header_right(title, back, right_icon, right_href):
    return (f'<div style="padding: 54px 18px 10px; display: flex; align-items: center; gap: 10px">'
            + link(back, "Back", imp("IconButton", "36px,36px", icon="arrow-back", size="36", tone="strong", label="Back"), "margin-left: -9px")
            + f'<h1 style="margin: 0; flex: 1; font-size: 20px; line-height: 26px; font-weight: 700">{title}</h1>'
            + link(right_href, right_icon, imp("IconButton", "36px,36px", icon=right_icon, size="36", tone="strong", label=right_icon)) + "</div>")


def group(title, rows):
    """SettingsGroup：小标题 + 圆角卡，行用 SettingsRow（最后一行 last）。rows = [(label, sub, value, control, href)]"""
    out = []
    for i, (label, sub, value, control, href) in enumerate(rows):
        dot = label.endswith(" ●"); tdot = label.endswith(" •"); label = label.removesuffix(" ●").removesuffix(" •")
        r = imp("SettingsRow", "100%,64px", label=label, sub=sub, **({"dot": "{{ yes }}"} if dot else {}), **({"trailingDot": "{{ yes }}"} if tdot else {}), value=value, control=control, **({"last": "{{ yes }}"} if i == len(rows) - 1 else {}))
        out.append(link(href, label, r) if href else r)
    t = f'<span style="padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--text-3)">{title}</span>' if title else ""
    return f'<div style="display: flex; flex-direction: column; gap: 8px">{t}<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">{"".join(out)}</div></div>'


def footer_btn(label, href="", variant="accent", disabled=False):
    b = imp("Button", "100%,48px", variant=variant, size="lg", full="{{ yes }}", label=label, **({"disabled": "{{ yes }}"} if disabled else {}))
    if href:
        b = link(href, label, b)
    return f'<div style="position: absolute; left: 0; right: 0; bottom: 0; padding: 10px 16px 34px; border-top: 1px solid var(--hair); background: var(--background)">{b}</div>'


def body(inner, gap=12, top=4):
    return f'<div style="padding: {top}px 16px 0; display: flex; flex-direction: column; gap: {gap}px">{inner}</div>'


def note(text, align="left"):
    return f'<span style="font-size: 12px; line-height: 16px; color: var(--muted-foreground); text-align: {align}">{text}</span>'


# ---------------- Account tab ----------------
ACC_TABS = [("Portfolio", P), ("Perps", P_PERPS), ("Assets", P_ASSETS)]


def account_head(active):
    chip = (f'<div style="display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0">{blockie(*ME, 36)}<span style="display: flex; flex-direction: column">'
            f'<span style="display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 700">Imported Account 1{icon("chevron-down", 14)}</span>{mono("0x7fea…d824", 11, 400, "var(--text-3)")}</span></div>')
    tabs = []
    for label, href in ACC_TABS:
        on = label == active
        u = '<span style="position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: var(--foreground)"></span>' if on else ""
        tabs.append(f'<a href="{href}" style="position: relative; padding-bottom: 7px; text-decoration: none; font-size: 14px; font-weight: {700 if on else 500}; color: var(--{"foreground" if on else "muted-foreground"})">{label}{u}</a>')
    return (f'<div style="padding: 54px 16px 0"><div style="display: flex; align-items: center; gap: 6px">{link(ACCOUNTS, "Switch account", chip, "flex: 1; min-width: 0")}'
            + link(NOTIF, "Notifications", imp("IconButton", "36px,36px", icon="notifications-outline", size="36", tone="strong", label="Notifications"))
            + link(PREFS, "Settings", imp("IconButton", "36px,36px", icon="settings-outline", size="36", tone="strong", label="Settings")) + "</div>"
            + f'<nav style="display: flex; gap: 18px; margin-top: 6px; border-bottom: 1px solid var(--hair)">{"".join(tabs)}</nav></div>')


def perf_row(label, value, tone="foreground", href=""):
    chev = icon("chevron-forward", 15, "var(--text-3)") if href else ""
    r = (f'<div style="display: flex; align-items: center; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid var(--hair)"><span style="font-size: 14px; color: var(--muted-foreground)">{label}</span>'
         f'<span style="display: flex; align-items: center; gap: 4px">{mono(value, 14, 600, "var(--" + tone + ")")}{chev}</span></div>')
    return link(href, label, r) if href else r


def portfolio_body():
    chart = ('<svg viewBox="0 0 402 110" width="100%" height="110" preserveAspectRatio="none" aria-hidden="true" style="display: block; margin-top: 10px">'
             '<defs><linearGradient id="pf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--foreground)" stop-opacity="0.18"></stop><stop offset="1" stop-color="var(--foreground)" stop-opacity="0"></stop></linearGradient></defs>'
             '<path d="M0 96 L90 96 L100 6 L140 8 L180 10 L186 16 L192 10 L240 12 L402 12 L402 110 L0 110 Z" fill="url(#pf)"></path>'
             '<path d="M0 96 L90 96 L100 6 L140 8 L180 10 L186 16 L192 10 L240 12 L402 12" fill="none" stroke="var(--foreground)" stroke-width="2"></path></svg>')
    ranges = "".join(f'<span style="font-family: {MONO}; font-size: 11px; padding: 4px 8px; border-radius: 6px; {"font-weight: 700; color: var(--foreground)" if r == "30D" else "color: var(--text-3)"}">{r}</span>' for r in ["24H", "7D", "30D", "All"])

    def qa(label, ic, href):
        b = (f'<div style="height: 66px; border-radius: 10px; background: var(--surface-2); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 700">'
             f'{icon(ic, 18, "var(--foreground)")}{label}</div>')
        return link(href, label, b)
    return (account_head("Portfolio")
            + '<div style="padding: 18px 16px 0">'
            + f'<span style="display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700">Account Value<span style="font-weight: 500; color: var(--muted-foreground)">PNL</span>{icon("eye-outline", 14)}</span>'
            + f'<div style="margin-top: 4px">{mono("$10,144.02", 34, 700)}</div><span style="display: flex; gap: 6px; align-items: center">{mono("-$28.42 (-7.07%)", 12, 600, "var(--short)")}{cap("30D")}</span></div>'
            + chart + f'<div style="display: flex; gap: 6px; padding: 6px 16px 0">{ranges}</div>'
            + f'<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 16px 16px 0">{qa("Deposit", "arrow-down", RECEIVE)}{qa("Withdraw", "arrow-up", WITHDRAW)}{qa("Transfer", "swap-horizontal", TRANSFER)}</div>'
            + f'<div style="padding: 22px 16px 0"><div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 4px"><span style="font-size: 16px; font-weight: 700">Performance</span>{cap("30D")}</div>'
            + perf_row("PNL", "-$28.42", "short") + perf_row("Volume", "$45,532.59") + perf_row("Max Drawdown", "10.37%")
            + perf_row("14D Volume", "$783", href=FEES) + perf_row("Fees (Taker / Maker)", "0.0450% / 0.0150%", href=FEES) + "</div>")


def perps_body():
    def mrow(label, value, tone="foreground", info=False, under=False):
        lab = f'<span style="font-size: 14px; color: var(--muted-foreground); {"text-decoration: underline dotted; text-underline-offset: 3px" if under else ""}">{label}</span>'
        if info:
            lab = f'<span style="display: flex; align-items: center; gap: 3px">{lab}{icon("information-circle-outline", 11, "var(--text-3)")}</span>'
        return f'<div style="display: flex; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid var(--hair)">{lab}{mono(value, 14, 600, "var(--" + tone + ")")}</div>'

    def pos(sym, side, mode, pnl, roe, tone, size_l, size, margin, funding, ftone, entry, mark, liq):
        stat = lambda k, v, t="foreground", right=False: f'<span style="display: flex; flex-direction: column; gap: 1px; {"text-align: right" if right else ""}">{cap(k)}{mono(v, 13, 600, "var(--" + t + ")")}</span>'
        return (f'<div style="padding: 14px 0; border-bottom: 1px solid var(--hair); display: flex; flex-direction: column; gap: 10px">'
                f'<div style="display: flex; justify-content: space-between"><span style="display: flex; flex-direction: column; gap: 4px"><span style="display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 700">{sym}{icon("share-outline", 13)}</span>'
                f'<span style="display: flex; gap: 4px">{imp("Tag", "36px,18px", label=side, tone="up")}{imp("Tag", "80px,18px", label=mode)}</span></span>'
                f'<span style="text-align: right; display: flex; flex-direction: column">{mono(pnl, 18, 700, "var(--" + tone + ")")}{mono(roe + " ROE", 11, 500, "var(--" + tone + ")")}</span></div>'
                f'<div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px">{stat(size_l, size)}{stat("Margin", margin)}{stat("Funding", funding, ftone, True)}{stat("Entry Price", entry)}{stat("Mark Price", mark)}{stat("Liq. Price", liq, "short", True)}</div>'
                + '<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px">'
                + "".join(imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label=l) for l in ["Close", "Reverse", "TP/SL"]) + "</div></div>")
    return (account_head("Perps")
            + f'<div style="padding: 18px 16px 0">{cap("Portfolio Value")}<div>{mono("$10,068.42", 34, 700)}</div><span style="display: flex; gap: 6px; align-items: center">{cap("Unrealized PNL")}{mono("-$3.45", 13, 600, "var(--short)")}</span>'
            + '<div style="margin-top: 12px">' + mrow("Available Margin", "$9,709.17") + mrow("Margin Used", "$5.98") + mrow("Perps Maintenance Margin", "$0.61", info=True, under=True)
            + mrow("Unified Account Ratio", "0.01%", "long", True, True) + mrow("Unified Account Leverage", "0.00×", info=True, under=True) + "</div></div>"
            + '<div style="padding: 14px 16px 0">' + imp("LineTabs", "100%,30px", items="Positions (2),Open Orders (0)", selected="Positions (2)")
            + '<div style="margin-top: 8px; width: 80px">' + link("mobile-trade-perp-sheet-close-all.dc.html", "Close all", imp("Button", "100%,32px", variant="surface", size="sm", full="{{ yes }}", label="Close all")) + "</div>"
            + pos("ETH-USDC", "Long", "Isolated 20×", "-$3.50", "-112.3%", "short", "Size (ETH)", "0.0250", "$5.98", "$6.40", "long", "$2,490.4", "$2,350.5", "$2,154.5")
            + pos("xyz:TSLA-USDC", "Long", "Cross 10×", "+$0.04", "+3.4%", "long", "Size (xyz:TSLA)", "0.032", "$1.22", "$0.08", "long", "$378.86", "$380.15", "—") + "</div>")


def assets_body():
    rows = [("US", "#2775ca", "USDC", "9,715.14751977", "$9,715.14", "—", "muted-foreground"), ("PU", "#6b7280", "PURR", "36.944", "$169.18", "-$1.04 (-0.6%)", "short"),
            ("HY", "#2bd4a3", "HYPE", "0.965576", "$149.22", "+$126.64 (+560.7%)", "long"), ("US", "#6b7280", "USDT", "1.20757312", "$0.96", "—", "muted-foreground")]
    out = "".join(f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--hair)">{coin(l, c, 32)}'
                  f'<span style="flex: 1; display: flex; flex-direction: column"><span style="font-size: 14px; font-weight: 700">{n}</span>{mono(b, 12, 400, "var(--muted-foreground)")}</span>'
                  f'<span style="text-align: right; display: flex; flex-direction: column">{mono(v, 14, 700)}{mono(p, 11, 500, "var(--" + t + ")")}</span></div>' for l, c, n, b, v, p, t in rows)
    return (account_head("Assets") + f'<div style="padding: 14px 16px 0"><div style="display: flex; justify-content: space-between; padding-bottom: 4px">{cap("Asset / Balance")}{cap("USDC Value / PNL")}</div>{out}</div>')


def transfer_body():
    return f'<div style="padding: 24px 0 40px; text-align: center">{note("Internal transfers are unavailable for unified accounts.", "center")}</div>'


# ---------------- Funds ----------------
def receive_body():
    addr = card(f'{cap("Your Hyperliquid address")}<div style="display: flex; align-items: center; gap: 8px">{mono("0x7fEA2b…4C1d824", 15, 700)}<span style="flex: 1"></span>'
                + imp("IconButton", "32px,32px", icon="copy-outline", size="32", tone="muted", label="Copy") + imp("IconButton", "32px,32px", icon="qr-code-outline", size="32", tone="muted", label="QR code") + "</div>", 14, 6)

    def method(title, desc, fee, eta, href=""):
        b = card(f'<div style="display: flex; align-items: center; justify-content: space-between"><span style="font-size: 15px; font-weight: 700">{title}</span>{icon("chevron-forward", 15, "var(--text-3)")}</div>'
                 f'{note(desc)}<div style="display: flex; gap: 6px">{imp("Tag", "40px,18px", label=fee)}{imp("Tag", "60px,18px", label=eta)}</div>', 14, 6)
        return link(href, title, b) if href else b
    return (back_header("Receive", P, True) + body(addr
            + method("USDC on Arbitrum", "Send from an exchange or another wallet. When it arrives, confirm once to move it into Hyperliquid.", "Free", "~1 min", DEPOSIT)
            + method("From another account on this device", "Switch to that account and send USDC to this account’s address. It arrives in seconds with no gas.", "Free", "A few seconds")
            + method("USDC on HyperEVM", "Send USDC on HyperEVM to this address. Moving it into Hyperliquid costs a little HYPE for gas.", "HYPE gas", "A few seconds")
            + method("BTC, ETH, SOL and more", "No gas needed: send from any wallet or exchange and it lands straight in your Hyperliquid spot balance (via Unit).", "Free", "Varies")
            + note("The first transfer into a new Hyperliquid account includes a one-time 1 USDC activation fee."), 10, 12))


def network_pill(name, lock_text):
    return (f'<div style="height: 40px; border-radius: 10px; background: var(--surface-2); padding: 0 14px; display: flex; align-items: center; gap: 8px">'
            f'<span style="width: 8px; height: 8px; border-radius: 999px; background: var(--info)"></span><span style="flex: 1; font-size: 14px; font-weight: 700">{name}</span>'
            f'{icon("lock-closed-outline", 12, "var(--text-3)")}<span style="font-size: 12px; color: var(--text-3)">{lock_text}</span></div>')


def amount_box(avail):
    pct = "".join(f'<span style="font-size: 12px; font-weight: 600; color: var(--muted-foreground); padding: 4px 10px">{p}</span>' for p in ["25%", "50%", "Max"])
    return (f'<div style="padding: 14px; border-radius: 14px; background: var(--surface-2); display: flex; flex-direction: column; gap: 6px">'
            f'<div style="display: flex; justify-content: space-between"><span style="font-size: 14px; color: var(--muted-foreground)">Amount</span>{mono(avail, 12, 400, "var(--muted-foreground)")}</div>'
            f'<div style="display: flex; justify-content: space-between; align-items: center">{mono("0.00", 24, 700, "var(--text-3)")}<span style="font-size: 13px; color: var(--muted-foreground)">USDC</span></div>'
            f'<div style="display: flex; gap: 4px; margin-left: -10px">{pct}</div></div>')


def withdraw_body():
    return (back_header("Withdraw", P, True) + body(
        imp("Field", "100%,44px", label="", value="USDC", mono="{{ no }}")
        + f'<div style="display: flex; flex-direction: column; gap: 6px">{cap("Withdraw to network")}{network_pill("Arbitrum", "Only network supported")}</div>'
        + f'<div style="display: flex; flex-direction: column; gap: 6px">{cap("Destination address on Arbitrum")}{imp("Field", "100%,44px", label="0x…", value="")}{note("Enter the wallet address that should receive the funds on Arbitrum.")}</div>'
        + amount_box("9,707.95 USDC available")
        + "<div>" + kv("Network fee", "1 USDC") + kv("Network", "Arbitrum") + kv("You’ll receive", "—") + kv("Est. arrival", "~5 min") + "</div>"
        + note("USDC is sent over Arbitrum to the destination address you entered and should arrive in about 5 minutes. A 1 USDC fee is deducted from the amount you withdraw.", "center"), 12, 12))


def deposit_body():
    return (back_header("Deposit", RECEIVE, True) + body(
        imp("Field", "100%,44px", label="", value="USDC", mono="{{ no }}")
        + f'<div style="display: flex; flex-direction: column; gap: 6px">{cap("From network")}{network_pill("Arbitrum", "Only network supported")}</div>'
        + amount_box("1,240.00 USDC on Arbitrum")
        + "<div>" + kv("You’ll receive", "—") + kv("Est. arrival", "~1 min") + "</div>"
        + note("The transaction is onchain. Your balance will update automatically after the bridge confirms it, usually in about 1 minute.", "center"), 12, 12))


def backup_gate_body():
    def opt(ic, title, desc, href):
        b = (f'<div style="display: flex; align-items: center; gap: 12px; padding: 14px; border-radius: 12px; background: var(--surface-2)">{icon(ic, 20, "var(--foreground)")}'
             f'<span style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 15px; font-weight: 700">{title}</span>{note(desc)}</span>{icon("chevron-forward", 15, "var(--text-3)")}</div>')
        return link(href, title, b)
    return (back_header("Back up wallet", P, True) + body(
        '<span style="font-size: 18px; font-weight: 700">Back up your wallet</span>'
        + f'<span style="font-size: 13px; line-height: 18px; color: var(--muted-foreground)">Back up your private key before you receive funds. This device may hold the only copy of it.</span>'
        + opt("document-text-outline", "Write down private key", "Shown on a protected screen: no screenshots, no copying.", EXPORT)
        + opt("cloud-outline", "Encrypted cloud backup", "Turns on cloud backup for every account on this device, encrypted with your backup password.", CLOUD), 10, 12))


# ---------------- Settings ----------------
def notif_body():
    return back_header("Notifications", P, True) + body(group("This account", [
        ("Fill notifications", "Silent alerts for this wallet, including trades made outside Sigla.", "", "toggle-off", ""),
        ("Bot notifications", "Alerts from your bots: event type and coin only.", "", "toggle-off", "")]), 12, 16)


def prefs_body():
    return back_header("Settings", P) + body(
        group("Account", [("Wallet", "", "0x7fea…d824", "chevron", ACCOUNTS), ("Account mode", "", "Unified", "chevron", ""), ("Profile", "", "", "chevron", ""),
                          ("Backup & recovery ●", "", "Not backed up", "chevron", BACKUP)])
        + group("Trading", [("Confirm orders", "Review before placing", "", "toggle", ""), ("Haptics", "On fills and slider steps", "", "toggle", "")])
        + group("Security & privacy", [("Hide balances", "Mask values across the app", "", "toggle-off", ""), ("App lock", "Ask for biometrics or device passcode after 1 minute away", "", "toggle-off", ""),
                                       ("Key protection", "This device has no hardware key protection, so on-device wallets are unavailable", "Not supported", "none", "")])
        + group("General", [("Theme", "", "System", "chevron", ""), ("Colors", "Up / down direction and palette", "", "chevron", COLORS), ("Language", "", "English", "chevron", ""),
                            ("Notifications", "", "", "chevron", NOTIF)]), 18, 4)


def colors_body():
    candles = "".join(f'<rect x="{i * 9}" y="{y}" width="5" height="{h}" rx="1" fill="var(--{t})"></rect>' for i, (y, h, t) in enumerate(
        [(30, 8, "long"), (26, 6, "short"), (34, 16, "short"), (42, 8, "long"), (38, 10, "short"), (30, 14, "long"), (24, 8, "short"), (12, 22, "long"), (14, 8, "short"), (8, 10, "long"), (2, 14, "long")]))
    preview = card(f'<div style="display: flex; justify-content: space-between; align-items: center"><span style="display: flex; flex-direction: column; gap: 2px">{cap("BTC-USD")}{mono("+2.41%", 20, 600, "var(--long)")}{mono("-1.08%", 14, 500, "var(--short)")}'
                   f'<span style="display: flex; gap: 4px; margin-top: 4px">{imp("Tag", "40px,18px", label="LONG", tone="up")}{imp("Tag", "44px,18px", label="SHORT", tone="down")}</span></span>'
                   f'<svg viewBox="0 0 100 60" width="130" height="78" aria-hidden="true">{candles}</svg></div>', 14, 0)

    def opt(title, sub, right, on, last=False):
        mark = (f'<span style="width: 20px; height: 20px; border-radius: 999px; background: var(--foreground); display: flex; align-items: center; justify-content: center">{icon("checkmark", 12, "var(--background)")}</span>'
                if on else '<span style="width: 20px; height: 20px; border-radius: 999px; background: var(--chip)"></span>')
        return (f'<div style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; {"background: var(--surface-hi);" if on else ""} {"" if last else "border-bottom: 1px solid var(--hair);"}">{mark}'
                f'<span style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 15px; font-weight: 600">{title}</span>{note(sub)}</span>{right}</div>')
    arrows = lambda up, dn: f'<span style="font-size: 14px; font-weight: 700"><span style="color: {up}">↑</span> <span style="color: {dn}">↓</span></span>'
    pal = lambda a, b: f'<span style="display: flex; gap: 3px">{"".join(f"<i style=\'width: 4px; height: {h}px; background: {c}; border-radius: 1px\'></i>" for h, c in [(6, a), (9, b), (5, a), (8, b), (6, a), (10, a)])}</span>'

    def box(title, rows):
        return f'<div style="display: flex; flex-direction: column; gap: 8px"><span style="padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--text-3)">{title}</span><div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">{rows}</div></div>'
    return back_header("Colors", PREFS, True) + body(
        preview
        + box("Direction", opt("Green up · Red down", "Common outside Greater China", arrows("#16a34a", "#e11d48"), True) + opt("Red up · Green down", "Common in Greater China markets", arrows("#e11d48", "#16a34a"), False, True))
        + box("Palette", opt("Classic", "Standard market green and red", pal("#16a34a", "#e11d48"), True) + opt("Brand", "Sigla teal against red", pal("#14b8a6", "#e11d48"), False)
              + opt("Colorblind-safe", "Blue and orange — readable with red-green color vision deficiency", pal("#2563eb", "#f59e0b"), False, True))
        + note("Applies to charts, order forms, P&amp;L and position lists across the app. Accent color is set separately in Appearance."), 16, 12)


# ---------------- Accounts ----------------
def accounts_body():
    def acc(b, name, addr, tag="", on=False):
        t = imp("Tag", "64px,18px", label=tag) if tag else ""
        chk = icon("checkmark", 14, "var(--foreground)") if on else ""
        r = (f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px; border-radius: 12px; background: var(--{"surface-hi" if on else "card"})">{blockie(*b, 36)}'
             f'<span style="flex: 1; display: flex; flex-direction: column"><span style="display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 700">{name}{t}{chk}</span>{mono(addr, 11, 400, "var(--text-3)")}</span>'
             + link(ACCOUNT, "Account details", imp("IconButton", "32px,32px", icon="ellipsis-vertical", size="32", tone="muted", label="More")) + "</div>")
        return link(P, "Switch to " + name, r) if not on else r
    return (header_right("Accounts", P, "settings-outline", PREFS)
            + body(imp("SearchField", "100%,44px", placeholder="Search name or address") + acc(ACC1, "Account 1", "0x072b…99a1") + acc(ME, "Imported Account 1", "0x7fea…d824", "Private key", True), 10, 4))


def account_detail_body():
    rows = "".join(f'<div style="display: flex; justify-content: space-between; padding: 12px 14px; {"" if i == 4 else "border-bottom: 1px solid var(--hair);"}"><span style="font-size: 13px; color: var(--muted-foreground)">{k}</span><span style="font-size: 13px; font-weight: 600">{v}</span></div>'
                   for i, (k, v) in enumerate([("Type", "Recovery phrase wallet"), ("Recovery phrase", "Recovery phrase 1"), ("Sign-in method", "Keys on this device"), ("Added", "10/24/2026, 13:03:23"), ("Last used", "10/25/2026, 11:26:46")]))
    return back_header("Account details", ACCOUNTS, True) + body(
        f'<div style="display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 8px 0">{blockie(*ACC1, 92)}<span style="display: flex; align-items: center; gap: 6px; font-size: 20px; font-weight: 700">Account 1{icon("pencil", 14)}</span></div>'
        + f'<div style="display: flex; flex-direction: column; gap: 6px">{cap("Wallet address")}<div style="height: 44px; border-radius: 10px; background: var(--card); padding: 0 12px; display: flex; align-items: center; justify-content: space-between">'
        + f'{mono("0x072B…<span style=\'color: var(--muted-foreground); font-weight: 400\'>eC6b55E995aF77ee858055aF70FEC610</span>99a1", 12, 700)}{icon("copy-outline", 14)}</div></div>'
        + f'<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">{rows}</div>'
        + link(P, "Switch to this account", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Switch to this account"))
        + link(EXPORT, "Show private key", imp("SettingsRow", "100%,44px", label="Show private key", sub="", control="chevron", last="{{ yes }}"), "border-radius: 10px; background: var(--card); overflow: hidden")
        + imp("Button", "100%,48px", variant="surface", size="lg", full="{{ yes }}", label="Hide account"), 12, 8)


def add_body():
    def opt(ic, title, sub, href):
        r = (f'<div style="display: flex; align-items: center; gap: 12px; padding: 14px; border-radius: 12px; background: var(--card)">'
             f'<span style="width: 32px; height: 32px; border-radius: 999px; background: var(--surface-2); display: flex; align-items: center; justify-content: center">{icon(ic, 16, "var(--foreground)")}</span>'
             f'<span style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 15px; font-weight: 700">{title}</span><span style="font-size: 13px; color: var(--muted-foreground)">{sub}</span></span>{icon("chevron-forward", 15, "var(--text-3)")}</div>')
        return link(href, title, r) if href else r
    return back_header("Add account", ACCOUNTS) + body(
        opt("add", "New account", "Create from your recovery phrase", ACCOUNTS) + opt("key-outline", "New recovery phrase", "Generate a recovery phrase and back it up", CREATE)
        + opt("download-outline", "Import recovery phrase", "12 or 24 words from another wallet", IMPORT) + opt("lock-closed-outline", "Import private key", "Add a single account", IMPORT)
        + opt("cloud-outline", "Restore from iCloud", "Accounts you backed up earlier", RESTORE) + opt("eye-outline", "Watch address", "Read-only, no signing", WATCH), 8, 4)


def create_body():
    # 现行 App screens/wallet/CreateWalletScreen.tsx：只有一段说明，按钮贴底
    return back_header("Create wallet", ADD, True) + body(
        '<span style="font-size: 13px; line-height: 18px; color: var(--muted-foreground)">A new recovery phrase is generated and kept in this device’s secure storage. It never leaves the device, and Sigla can’t see or recover it.</span>', 12, 12)


def import_body():
    phrase = ('<div style="position: relative; height: 140px; border-radius: 14px; background: var(--surface-2); padding: 14px"><span style="font-size: 15px; color: var(--text-3)">Recovery phrase</span>'
              f'<span style="position: absolute; right: 12px; top: 12px">{icon("eye-off-outline", 20)}</span></div>')
    return back_header("Import recovery phrase", ADD, True) + body(
        imp("Segmented", "100%,38px", items="Recovery phrase,Private key", selected="Recovery phrase")
        + note("Enter or paste your 12 or 24-word recovery phrase, with a space between words. It stays in this device’s secure storage and never leaves the device.")
        + phrase + imp("Field", "100%,56px", size="auth", label="Wallet name (optional)", value="", mono="{{ no }}"), 12, 12)


def watch_body():
    return back_header("Watch an address", ADD, True) + body(
        note("Follow any Hyperliquid account’s positions and history. A watched address is read-only: you can’t trade, deposit or transfer from it.")
        + imp("Field", "100%,56px", size="auth", label="Address", value="") + imp("Field", "100%,56px", size="auth", label="Account name (optional)", value="", mono="{{ no }}"), 12, 12)


def restore_body():
    return back_header("Restore from cloud backup", ADD, True) + body(note("No Sigla backup found in this cloud account."), 12, 12)


# ---------------- Backup ----------------
def backup_body():
    alert = card(f'<div style="display: flex; gap: 12px; align-items: center"><span style="width: 36px; height: 36px; border-radius: 999px; background: color-mix(in oklch, var(--warning) 15%, transparent); color: var(--warning); display: flex; align-items: center; justify-content: center; font-weight: 800">!</span>'
                 f'<span style="display: flex; flex-direction: column"><span style="font-size: 16px; font-weight: 700">Not backed up</span><span style="font-size: 13px; color: var(--muted-foreground)">2 accounts at risk</span></span></div>'
                 + note("If you lose this phone or delete the app, you won’t be able to get these accounts back. Back up each item marked below.")
                 + link(CLOUD, "Turn on iCloud backup", imp("Button", "100%,40px", variant="accent", size="md", full="{{ yes }}", label="Turn on iCloud backup")), 16, 10)
    return back_header("Backup &amp; recovery", PREFS) + body(
        alert
        + group("Cloud backup", [("Back up to iCloud", "All accounts, including new ones", "", "toggle-off", CLOUD)])
        + note("Includes every recovery phrase, private key and watched address on this device. Sigla encrypts them on this device before uploading, so no one can open the backup without your password, including Sigla.")
        + group("Recovery phrase", [("Recovery phrase 1 •", "1 account · Not backed up", "", "chevron", PHRASE)])
        + group("Private key", [("Imported Account 1 •", "Not backed up", "", "chevron", EXPORT)])
        + link(RESET, "Reset wallet", '<div style="height: 48px; border-radius: 12px; background: var(--surface-2); display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: 700; color: var(--short)">Reset wallet</div>')
        + note("Removes all accounts from this device. Cloud backups are kept."), 16, 4)


def cloud_body():
    # 现行 App 云备份设密码屏（标题 Cloud backup；落点名真机为 iCloud）
    check = lambda t: f'<span style="display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted-foreground)">{icon("ellipse-outline", 14, "var(--text-3)")}{t}</span>'
    bars = '<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px">' + '<span style="height: 3px; border-radius: 2px; background: var(--hair)"></span>' * 4 + "</div>"
    return back_header("Cloud backup", BACKUP, True) + body(
        '<span style="font-size: 18px; font-weight: 700">Back up to iCloud</span>'
        + note("Set a password to encrypt your backup. Sigla encrypts everything on this device before uploading — without the password, nobody (including Sigla) can open it.")
        + note("2 items on this device will be uploaded: recovery phrases, private keys and watched addresses. You’ll confirm once.")
        + imp("Field", "100%,52px", label="Backup password", value="") + imp("Field", "100%,52px", label="Confirm password", value="")
        + bars + check("At least 12 characters") + check("Hard to guess (avoid common words and patterns)") + check("Both passwords match")
        + '<div style="padding: 12px 14px; border-radius: 12px; background: var(--well); font-size: 13px; line-height: 18px">Sigla doesn’t store this password and can’t reset it. If you forget it, the backup can’t be used.</div>', 10, 12)


def phrase_body():
    # 现行 App screens/wallet/backup-recovery/RecoveryPhraseScreen.tsx（显示前）
    acc = (f'<div style="display: flex; align-items: center; gap: 12px; padding: 12px 14px">{blockie(*ACC1, 36)}<span style="flex: 1; display: flex; flex-direction: column">'
           f'<span style="font-size: 15px; font-weight: 600">Account 1</span>{mono("0x072b…99a1", 11, 400, "var(--text-3)")}</span>{icon("chevron-forward", 15, "var(--text-3)")}</div>')
    card_ = lambda inner: f'<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">{inner}</div>'
    return back_header("Recovery phrase 1", BACKUP) + body(
        card_(imp("SettingsRow", "100%,44px", label="Name", sub="", value="Recovery phrase 1 ✎", control="none", last="{{ yes }}"))
        + '<div style="display: flex; flex-direction: column; gap: 8px">' + card_(
            imp("SettingsRow", "100%,56px", label="Show recovery phrase", sub="Protected screen: no screenshots, no copying", control="chevron")
            + link(BACKUP_GATE, "Back up", imp("SettingsRow", "100%,44px", label="Back up", sub="", value="Not backed up", control="chevron", last="{{ yes }}")))
        + note("Not backed up. Write this phrase down or back it up to the cloud.") + "</div>"
        + f'<span style="padding: 12px 4px 0; font-size: 14px; font-weight: 600; color: var(--text-3)">Accounts</span>' + card_(link(ACCOUNT, "Account 1", acc))
        + imp("Button", "100%,48px", variant="surface", size="lg", full="{{ yes }}", label="Remove recovery phrase", disabled="{{ yes }}")
        + note("Add another account before removing your last one.", "center"), 12, 12)


def export_body():
    # 现行 App /wallet/export 显示前：三条警示 + 贴底「Show private key」
    warn = lambda t: f'<span style="display: flex; gap: 8px; font-size: 13px; line-height: 18px; color: var(--muted-foreground)"><span style="padding-top: 2px">{icon("warning-outline", 14, "var(--muted-foreground)")}</span>{t}</span>'
    return back_header("Private key", ACCOUNT, True) + body(
        warn("Anyone with this private key can take all funds in this account.")
        + warn("Never share it, and never type it into a website or another app you don’t trust.")
        + warn("Screenshots, screen recordings and copying are blocked on this screen."), 8, 12)


def reset_body():
    # 现行 App screens/account/setup/ResetWalletScreen.tsx：说明 + 云备份提示 + 本机条目（未备份带 Back up）+ 勾选；全部备份后才多出第二个勾选
    items = "".join(f'<div style="display: flex; align-items: center; gap: 10px; padding: 8px 0">{icon("alert-circle", 16, "var(--warning)")}'
                    f'<span style="flex: 1; display: flex; flex-direction: column"><span style="font-size: 14px; font-weight: 600">{n}</span><span style="font-size: 12px; color: var(--warning)">{s}</span></span>'
                    + link(BACKUP_GATE, "Back up", imp("Button", "72px,32px", variant="surface", size="sm", label="Back up")) + "</div>"
                    for n, s in [("Recovery phrase 1", "Not backed up · 1 account"), ("Imported Account 1", "Not backed up · Private key")])
    return back_header("Reset wallet", BACKUP, True) + body(
        note("This removes every wallet, account and setting from this device. Your funds stay on-chain; you can get them back with your recovery phrases, private keys or cloud backups.")
        + f'<div style="display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-radius: 12px; background: var(--card); font-size: 13px; line-height: 18px">{icon("cloud-outline", 16, "var(--long)")}Your cloud backups are not deleted. You can restore from them after reset.</div>'
        + f'<div style="display: flex; justify-content: space-between; align-items: center"><span style="font-size: 13px; color: var(--text-3)">On this device</span>{imp("Tag", "92px,18px", label="2 not backed up", tone="warning")}</div>'
        + f"<div>{items}</div>"
        + f'<div style="display: flex; gap: 10px; align-items: flex-start">{imp("Checkbox", "20px,20px", checked="{{ no }}", label="")}<span style="font-size: 14px; line-height: 19px">I understand that wallets I haven’t backed up will be lost for good.</span></div>', 12, 12)


# ---------------- Onboarding ----------------
def signed_out_body():
    # 现行 App screens/portfolio/DisconnectedAccountView.tsx（SIGLA-1065）+ WalletTopBar 访客左槽「Account › / Not connected」
    head = (f'<div style="padding: 54px 16px 0; display: flex; align-items: center; gap: 6px">'
            + link(SETUP, "Account, not connected", f'<div style="display: flex; align-items: center; gap: 10px">{icon("wallet-outline", 19, "var(--text-3)")}<span style="display: flex; flex-direction: column">'
                   f'<span style="display: flex; align-items: center; gap: 4px; font-size: 18px; font-weight: 700">Account{icon("chevron-forward", 15, "var(--text-3)")}</span>'
                   f'<span style="font-size: 12px; font-weight: 500; color: var(--text-3)">Not connected</span></span></div>', "flex: 1")
            + link(NOTIF, "Notifications", imp("IconButton", "36px,36px", icon="notifications-outline", size="36", tone="strong", label="Notifications"))
            + link(PREFS, "Settings", imp("IconButton", "36px,36px", icon="settings-outline", size="36", tone="strong", label="Settings")) + "</div>")
    value = (f'<div style="padding: 14px 18px 4px"><span style="font-size: 15px; font-weight: 500; color: var(--text-3)">Account Value</span>'
             f'<div style="margin-top: 3px">{mono("$0.00", 34, 700)}</div><span style="display: flex; align-items: center; gap: 8px; margin-top: 4px">{imp("Tag", "100px,18px", label="+$0.00 (0.00%)")}'
             f'<span style="font-size: 12px; color: var(--text-3)">Today</span></span></div>')
    connect = '<div style="padding: 12px 16px 0">' + link(SETUP, "Connect wallet", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Connect wallet")) + "</div>"
    qa = '<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; padding: 12px 16px 0; opacity: 0.55">' + "".join(
        f'<div style="padding: 14px 0; border-radius: 14px; background: var(--card); display: flex; flex-direction: column; align-items: center; gap: 7px">{icon(ic, 19, "var(--text-3)")}'
        f'<span style="font-size: 12px; font-weight: 600; color: var(--muted-foreground)">{l}</span></div>' for ic, l in [("arrow-down", "Deposit"), ("arrow-up", "Withdraw"), ("swap-horizontal", "Transfer")]) + "</div>"
    rows = ('<div style="margin: 16px 16px 0; padding: 4px 16px; border-radius: var(--rad-card); background: var(--card)">'
            + "".join(f'<div style="display: flex; justify-content: space-between; padding: 9px 0; {"" if i == 2 else "border-bottom: 1px solid var(--hair);"}"><span style="font-size: 14px; color: var(--muted-foreground)">{k}</span>{mono(v, 14, 600)}</div>'
                      for i, (k, v) in enumerate([("Available Margin", "$0.00"), ("Margin in Use", "$0.00"), ("Unrealized PnL", "+$0.00")])) + "</div>")
    empty = (f'<div style="margin: 28px auto 0; max-width: 280px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center">'
             f'<span style="width: 49px; height: 49px; border-radius: 14px; background: var(--well); display: flex; align-items: center; justify-content: center">{icon("reader-outline", 24, "var(--text-3)")}</span>'
             f'<span style="font-size: 15px; font-weight: 700">No positions yet</span><span style="font-size: 13px; line-height: 18px; color: var(--muted-foreground)">Connect a wallet to view your balances, positions and trading activity.</span></div>')
    return head + value + connect + qa + rows + empty


def setup_body():
    return (f'<div style="display: flex; flex-direction: column; gap: 6px; padding: 4px 0 6px"><span style="font-size: 22px; font-weight: 700">Set up your wallet</span>'
            f'<span style="font-size: 14px; line-height: 19px; color: var(--muted-foreground)">You need a wallet to deposit and trade. Your keys stay on this device.</span></div>'
            + link(CREATE, "Create a new wallet", imp("Button", "100%,56px", variant="accent", size="xl", full="{{ yes }}", label="Create a new wallet"))
            + link(IMPORT, "Import with recovery phrase", imp("Button", "100%,56px", variant="surface", size="xl", full="{{ yes }}", label="Import with recovery phrase"))
            + link(RESTORE, "Restore from iCloud backup", imp("Button", "100%,56px", variant="surface", size="xl", full="{{ yes }}", label="Restore from iCloud backup"))
            + link(ADD, "Other ways", imp("Button", "100%,40px", variant="ghost", size="md", full="{{ yes }}", label="Other ways"))
            + f'<span style="text-align: center; font-size: 12px; color: var(--text-3)">Sigla never sees your recovery phrase.</span>')


FILES = {
    P: screen("Account · Portfolio", portfolio_body(), tab="Account"),
    P_PERPS: screen("Account · Perps", perps_body(), tab="Account"),
    P_ASSETS: screen("Account · Assets", assets_body(), tab="Account"),
    TRANSFER: sheet("Transfer USDC", P, transfer_body(), P),
    RECEIVE: screen("Receive · 入口：Deposit（未备份先进备份屏）", receive_body(), tab=None),
    DEPOSIT: screen("Deposit", deposit_body(), tab=None, footer=footer_btn("Deposit USDC", "", "accent", True)),
    WITHDRAW: screen("Withdraw", withdraw_body(), tab=None, footer=footer_btn("Withdraw USDC", "", "accent", True)),
    BACKUP_GATE: screen("Back up wallet", backup_gate_body(), tab=None, footer=footer_btn("Later (browse only, can’t receive funds)", RECEIVE, "ghost")),
    NOTIF: screen("Notifications", notif_body(), tab=None),
    PREFS: screen("Settings", prefs_body(), tab=None),
    COLORS: screen("Colors", colors_body(), tab=None),
    ACCOUNTS: screen("Accounts", accounts_body(), tab=None, footer=footer_btn("Add account", ADD, "surface")),
    ACCOUNT: screen("Account details", account_detail_body(), tab=None),
    ADD: screen("Add account", add_body(), tab=None),
    CREATE: screen("Create wallet", create_body(), tab=None, footer=footer_btn("Create wallet", BACKUP_GATE)),
    IMPORT: screen("Import recovery phrase", import_body(), tab=None, footer=footer_btn("Import", "", "accent", True)),
    WATCH: screen("Watch an address", watch_body(), tab=None, footer=footer_btn("Watch address", "", "accent", True)),
    RESTORE: screen("Restore from cloud backup", restore_body(), tab=None),
    BACKUP: screen("Backup & recovery", backup_body(), tab=None),
    CLOUD: screen("Cloud backup", cloud_body(), tab=None, footer=footer_btn("Turn on backup", BACKUP, "accent", True)),
    PHRASE: screen("Recovery phrase 1", phrase_body(), tab=None),
    EXPORT: screen("Private key", export_body(), tab=None, footer=footer_btn("Show private key", "", "accent")),
    RESET: screen("Reset wallet", reset_body(), tab=None, footer=footer_btn("Reset wallet", "", "surface", True)),
    SIGNED_OUT: screen("Account · Not connected", signed_out_body(), tab="Account"),
    SETUP: sheet("Set up your wallet", SIGNED_OUT, setup_body(), SIGNED_OUT, header=False),  # 现行 SetupWalletSheet 无 SheetHeader，大标题即标题
}
for fn, html in FILES.items():
    open(f"{OUT}/{fn}", "w", encoding="utf-8").write(html)
print(len(FILES), "screens")
