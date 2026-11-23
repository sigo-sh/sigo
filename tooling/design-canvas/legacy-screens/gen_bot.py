"""Bot 功能区（ADR-0193 第 3 阶段）。结构与文案照 apps/mobile/src/screens/bot 现行实现：Bot tab = 单线程会话（BotTopBar 切 bot），
routines 列表 / 详情 / 表单、模板、Bot settings。Bot 只在 mobile（web 不做）。
用法：python3 -I gen_bot.py <canvas project 目录>
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mobile_common import *  # noqa: E402,F403

OUT = sys.argv[1]
BOT = "mobile-bot.dc.html"
SWITCHER = "mobile-bot-sheet-switcher.dc.html"
FORM = "mobile-bot-sheet-form.dc.html"
SIGNED_OUT = "mobile-bot-signed-out.dc.html"
SETTINGS = "mobile-bot-settings.dc.html"
ROUTINES = "mobile-bot-routines.dc.html"
ROUTINE = "mobile-bot-routine.dc.html"
ROUTINE_FORM = "mobile-bot-routine-form.dc.html"
TEMPLATES = "mobile-bot-templates.dc.html"
PERP = "mobile-trade-perp.dc.html"
SETUP = "mobile-onboarding-sheet-setup.dc.html"
SIGN_IN = "mobile-bot-sign-in.dc.html"


def textarea(label, placeholder, maxlen, value=""):
    # apps/mobile/src/ui/patterns/textarea-field：label 在框上方，框 min-h 98，右下字数
    body = (f'<span style="font-size: 15px; line-height: 21px">{value}</span>' if value
            else f'<span style="font-size: 15px; line-height: 21px; color: var(--text-3)">{placeholder}</span>')
    return (f'<div style="display: flex; flex-direction: column; gap: 5px"><span style="font-size: 12px; color: var(--muted-foreground)">{label}</span>'
            f'<div style="min-height: 98px; box-sizing: border-box; border-radius: var(--rad-card); background: var(--surface-2); padding: 12px 14px">{body}</div>'
            f'<span style="align-self: flex-end; font-size: 11px; color: var(--muted-foreground)">{len(value)} / {maxlen}</span></div>')


def drop(label, grow=False):
    # ui/primitives/drop-button：32 高、surface-2、文字 + chevron
    return (f'<span style="height: 32px; border-radius: 8px; background: var(--surface-2); padding: 0 10px 0 12px; display: inline-flex; align-items: center; gap: 6px; {"flex: 1; min-width: 0;" if grow else ""}">'
            f'<span style="font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{label}</span>{icon("chevron-down", 14, "var(--text-3)")}</span>')


def top_bar(name="Morning Brief"):
    sw = f'<span style="display: flex; align-items: center; gap: 6px"><span style="font-size: 17px; font-weight: 700">{name}</span>{icon("chevron-down", 16, "var(--text-3)")}</span>'
    return (f'<div style="padding: 54px 12px 8px 16px; display: flex; align-items: center; gap: 2px; border-bottom: 1px solid var(--hair)">{link(SWITCHER, "Switch bot", sw, "flex: 1")}'
            + link(ROUTINES, "Routines", imp("IconButton", "36px,36px", icon="alarm-outline", size="36", tone="strong", label="Routines"))
            + link(FORM, "Edit bot", imp("IconButton", "36px,36px", icon="create-outline", size="36", tone="strong", label="Edit bot"))
            + link(SETTINGS, "Bot settings", imp("IconButton", "36px,36px", icon="settings-outline", size="36", tone="strong", label="Bot settings")) + "</div>")


def user_msg(text):
    return f'<div style="display: flex; justify-content: flex-end"><span style="max-width: 78%; padding: 10px 14px; border-radius: 18px 18px 4px 18px; background: var(--surface-2); font-size: 15px; line-height: 21px">{text}</span></div>'


def bot_msg(inner, meta=""):
    m = f'<span style="display: flex; align-items: center; gap: 4px">{cap(meta)}{icon("chevron-forward", 11, "var(--text-3)")}</span>' if meta else ""
    return f'<div style="display: flex; flex-direction: column; gap: 8px; font-size: 15px; line-height: 22px">{inner}{m}</div>'


def research_card():
    def row(l, c, title, sub, val, tone):
        return link(PERP, "Open " + title, f'<div style="display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--card)">{coin(l, c, 28)}'
                    f'<span style="flex: 1; display: flex; flex-direction: column"><span style="font-size: 13px; font-weight: 700">{title}</span>{cap(sub)}</span>'
                    f'{mono(val, 13, 600, "var(--" + tone + ")")}{icon("chevron-forward", 14, "var(--text-3)")}</div>')
    return ('<div style="display: flex; flex-direction: column; gap: 6px">' + row("HY", "#2bd4a3", "HYPE · Long", "Size 0.15", "-1.94 USD (-130.5%)", "short")
            + row("B", "#f7931a", "BTC", "80,886.5", "-0.12%", "short") + "</div>")


def proposal_card():
    return card('<span style="font-size: 15px; font-weight: 700">Set up this routine?</span>'
                + f'<div style="display: flex; flex-direction: column; gap: 2px">{cap("Name")}<span style="font-size: 14px; font-weight: 600">BTC margin watch</span></div>'
                + f'<div style="display: flex; flex-direction: column; gap: 2px">{cap("What the bot does each time")}<span style="font-size: 14px">Check my BTC position every 15 minutes and warn me when margin ratio passes 60%.</span></div>'
                + '<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">'
                + imp("Button", "100%,40px", variant="surface", size="md", full="{{ yes }}", label="Decline")
                + link(ROUTINE, "Set up", imp("Button", "100%,40px", variant="accent", size="md", full="{{ yes }}", label="Set up")) + "</div>", 14, 10)


def composer():
    return (f'<div style="position: absolute; left: 0; right: 0; bottom: 0; padding: 8px 16px 98px; background: var(--background)">'
            f'<div style="display: flex; gap: 8px; align-items: flex-end"><div style="flex: 1; height: 40px; border-radius: 12px; background: var(--surface-2); display: flex; align-items: center; padding: 0 12px">'
            f'<span style="font-size: 15px; color: var(--text-3)">Message your bot</span></div>'
            f'<span style="height: 48px; padding: 0 14px; border-radius: 12px; background: var(--surface-2); display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 600; color: var(--muted-foreground)">{icon("arrow-up", 15, "var(--muted-foreground)")}Send</span></div></div>')


def bot_body():
    thread = ('<div style="padding: 16px 16px 72px; display: flex; flex-direction: column; gap: 16px">'
              + bot_msg('<b>Overnight markets</b><span>BTC 80,886.5 (-0.12%) · ETH 2,365.1 (-0.78%) · HYPE 76.404 (-0.97%). Moves were small; ZEC led gains and NEAR fell most. Funding on BTC/ETH/HYPE stayed at 0.0013%/h — longs still pay.</span>'
                        '<b>Your account</b><span>Equity $40.04, withdrawable $18.62, unified account. HYPE long 0.15 (9×, cross): entry 89.363 → mark 76.404, unrealized -$1.94.</span>' + research_card(), "Run details")
              + user_msg("How close is my HYPE position to liquidation?")
              + bot_msg("HYPE has no liquidation price right now — cross margin covers it with your spot USDC. Margin ratio is 2.31%.", "Run details")
              + user_msg("Warn me if it gets tight.")
              + bot_msg("I can watch this for you on a schedule." + proposal_card()) + "</div>")
    return top_bar() + thread


def switcher_body():
    def b(name, sub, on=False):
        chk = icon("checkmark", 16, "var(--foreground)") if on else ""
        r = (f'<div style="display: flex; align-items: center; gap: 10px; padding: 12px 4px; border-bottom: 1px solid var(--hair)"><span style="width: 32px; height: 32px; border-radius: 999px; background: var(--primary-dim); display: flex; align-items: center; justify-content: center">{icon("tab-bot", 16, "var(--primary)")}</span>'
             f'<span style="flex: 1; display: flex; flex-direction: column"><span style="font-size: 15px; font-weight: 700">{name}</span><span style="font-size: 12px; color: var(--muted-foreground)">{sub}</span></span>{chk}</div>')
        return link(BOT, name, r)
    return (cap("Your bots") + "<div>" + b("Morning Brief", "Daily morning brief", True) + b("Trade Review", "Weekly trade review") + "</div>"
            + link(FORM, "New bot", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="New bot"))
            + link(TEMPLATES, "Start from a template", imp("Button", "100%,48px", variant="surface", size="lg", full="{{ yes }}", label="Start from a template")))


def form_body():
    # 现行 App screens/bot/chat/BotFormSheet.tsx：Field Name + TextareaField（4000 字）+ 默认 lg 按钮，名称为空时禁用
    return (imp("Field", "100%,52px", label="Name", value="", mono="{{ no }}")
            + textarea("What should this bot do?", "For example: watch my BTC position and warn me when margin gets tight.", 4000)
            + link(BOT, "Create bot", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Create bot", disabled="{{ yes }}")))


def signed_out_body():
    # 现行 App screens/bot/BotTabViews.tsx 访客态：顶栏只有「Bot」标题；IconHero chatbubbles-outline（neutral）+ 满宽 Log in
    return ('<div style="padding: 54px 18px 0"><h1 style="margin: 0; font-size: 20px; line-height: 26px; font-weight: 700">Bot</h1></div>'
            f'<div style="display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 250px 20px 0; text-align: center">'
            f'<span style="width: 49px; height: 49px; border-radius: 14px; background: var(--well); display: flex; align-items: center; justify-content: center">{icon("chatbubbles-outline", 24, "var(--text-3)")}</span>'
            f'<span style="margin-top: 4px; font-size: 16px; font-weight: 700">Meet your Sigla Bot</span>'
            f'<span style="font-size: 14px; line-height: 19px; color: var(--muted-foreground)">A teammate that watches markets, checks your risk and reports back. Log in to get started.</span>'
            + '<div style="align-self: stretch; margin-top: 16px">' + link(SETUP, "Log in", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Log in")) + "</div></div>")


def group(title, rows):
    out = []
    for i, (label, sub, value, control, href) in enumerate(rows):
        r = imp("SettingsRow", "100%,64px", label=label, sub=sub, value=value, control=control, **({"last": "{{ yes }}"} if i == len(rows) - 1 else {}))
        out.append(link(href, label, r) if href else r)
    t = f'<span style="padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--text-3)">{title}</span>' if title else ""
    return f'<div style="display: flex; flex-direction: column; gap: 8px">{t}<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">{"".join(out)}</div></div>'


def body(inner, gap=12, top=4):
    return f'<div style="padding: {top}px 16px 0; display: flex; flex-direction: column; gap: {gap}px">{inner}</div>'


def settings_body():
    return back_header("Bot settings", BOT, True) + body(
        group("", [("Model", "Your model key, shared by all your bots", "", "chevron", ""), ("Profile", "What your bots know about you", "0/50", "chevron", "")])
        + group("", [("Usage", "Tokens and estimated cost by day", "", "chevron", "")])
        + group("Today’s quota", [("Notifications", "Alerts past the limit stay in the thread", "30 of 30 left", "none", ""), ("Web searches", "", "26 of 30 left", "none", "")])
        + group("Status", [("Bot running", "Your bots check, run routines and notify you in the cloud.", "", "toggle", "")])
        + card(f'<div style="display: flex; align-items: center"><span style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 14px; font-weight: 600; color: var(--short)">Delete all Bot data</span>'
               f'<span style="font-size: 12px; color: var(--text-3)">Bots, conversations, routines, profile and model key</span></span>{icon("chevron-forward", 17, "var(--text-3)")}</div>', 14, 0), 14, 12)


def routines_body():
    def r(name, trig, nxt):
        row = (f'<div style="display: flex; align-items: center; gap: 10px; padding: 14px; border-radius: 12px; background: var(--card)">'
               f'<span style="flex: 1; display: flex; flex-direction: column; gap: 2px"><span style="font-size: 14px; font-weight: 700">{name}</span><span style="font-size: 12px; color: var(--muted-foreground)">{trig}</span><span style="font-size: 12px; color: var(--muted-foreground)">{nxt}</span></span>'
               + icon("chevron-forward", 17, "var(--text-3)") + "</div>")
        return link(ROUTINE, name, row)
    return back_header("Routines", BOT) + body(
        note_("Routines run on Sigla’s servers on schedule, even when the app is closed. Results land in this bot’s conversation.")
        + r("Daily morning brief", "Every day 08:00 · Asia/Shanghai", "Next 10/26/2026, 08:00:00")
        + link(ROUTINE_FORM, "New routine", imp("Button", "100%,48px", variant="surface", size="lg", full="{{ yes }}", label="+ New routine")), 10, 8)


def note_(t):
    return f'<span style="font-size: 12px; line-height: 16px; color: var(--muted-foreground)">{t}</span>'


def routine_body():
    rows = "".join(f'<div style="display: flex; justify-content: space-between; padding: 14px; {"" if i == 3 else "border-bottom: 1px solid var(--hair);"}"><span style="font-size: 14px; font-weight: 600">{k}</span><span style="font-size: 14px; color: var(--text-3)">{v}</span></div>'
                   for i, (k, v) in enumerate([("Schedule", "Every day 08:00 · Asia/Shanghai"), ("Next run", "10/26/2026, 08:00:00"), ("Last run", "—"), ("Model", "Chat model")]))
    return (header_edit("Daily morning brief", ROUTINES, ROUTINE_FORM) + body(
        '<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">'
        + imp("SettingsRow", "100%,64px", label="On", sub="Runs on schedule while your model key works and Bot is active.", control="toggle") + rows + "</div>"
        + f'<span style="padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--text-3)">Task</span>'
        + card('<span style="font-size: 14px; line-height: 20px">Give the mark price, 24h change, funding (hourly and annualized) and OI change for BTC, ETH, SOL and every coin I hold; list the liquidation distance of each position; search the past 24h for up to 3 headlines about Hyperliquid or the crypto market, with sources. Keep the whole brief under 300 words.</span>', 14, 0)
        + f'<span style="padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--text-3)">Recent runs</span>'
        + imp("EmptyState", "100%,160px", text="No runs yet. Results will appear in the bot’s conversation.", icon="time-outline")
        + imp("Button", "100%,40px", variant="ghost", size="md", full="{{ yes }}", label="Delete routine"), 12, 12))


def header_edit(title, back, href):
    return (f'<div style="padding: 54px 18px 10px; display: flex; align-items: center; gap: 10px">'
            + link(back, "Back", imp("IconButton", "36px,36px", icon="arrow-back", size="36", tone="strong", label="Back"), "margin-left: -9px")
            + f'<h1 style="margin: 0; flex: 1; font-size: 20px; line-height: 26px; font-weight: 700">{title}</h1>'
            + link(href, "Edit routine", imp("IconButton", "36px,36px", icon="create-outline", size="36", tone="strong", label="Edit routine")) + "</div>")


def routine_form_body():
    # 现行 App screens/bot/routines/BotRoutineFormScreen.tsx 新建默认态：触发 = 按时间（Every day 08:00 · 设备时区）、Chat model、On
    lab = lambda t: f'<span style="font-size: 12px; color: var(--muted-foreground)">{t}</span>'
    when = (f'<div style="display: flex; flex-direction: column; gap: 10px">{lab("When")}'
            + imp("Segmented", "100%,38px", items="Every day,Weekdays,Weekly", selected="Every day")
            + f'<div style="display: flex; align-items: center; gap: 8px">{drop("08")}<span style="color: var(--text-3)">:</span>{drop("00")}</div>'
            + f'<div style="display: flex">{drop("Asia/Shanghai (this device)")}</div></div>')
    model = f'<div style="display: flex; flex-direction: column; gap: 8px">{lab("Model")}' + imp("Segmented", "100%,38px", items="Chat model,Watch model", selected="Chat model") + "</div>"
    on = '<div style="border-radius: var(--rad-card); background: var(--card); overflow: hidden">' + imp("SettingsRow", "100%,52px", label="On", sub="", control="toggle", last="{{ yes }}") + "</div>"
    return (back_header("New routine", ROUTINES) + body(
        imp("Field", "100%,52px", label="Name", value="", mono="{{ no }}")
        + imp("Segmented", "100%,38px", items="On a schedule,When conditions are met", selected="On a schedule")
        + when
        + textarea("What should the bot do each time?", "For example: summarize BTC and ETH funding and my open positions.", 2000)
        + model + on
        + link(ROUTINE, "Create routine", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Create routine", disabled="{{ yes }}")), 16, 8))


def templates_body():
    # 现行 App screens/bot/routines/BotTemplatesScreen.tsx + contexts/bot 的 botTemplates / templateCopy
    def t(name, schedule, notes, summary, cost):
        n = "".join(f'<span style="font-size: 11px; color: var(--text-3)">{x}</span>' for x in notes)
        return card(f'<div style="display: flex; flex-direction: column; gap: 3px"><span style="font-size: 15px; font-weight: 600">{name}</span><span style="font-size: 12px; color: var(--text-3)">{schedule}</span>{n}</div>'
                    + f'<span style="font-size: 12px; line-height: 17px; color: var(--muted-foreground)">{summary}</span><span style="font-size: 11px; color: var(--text-3)">{cost}</span>'
                    + imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Use this template", disabled="{{ yes }}"), 14, 12)
    return back_header("Templates", SWITCHER) + body(
        '<span style="font-size: 12px; line-height: 17px; color: var(--muted-foreground)">Start a bot from an official template. It comes with a routine you can change or turn off any time, and later template updates won’t overwrite it.</span>'
        + imp("Callout", "100%,52px", tone="warning", title="", body="Connect a working model to use a template. You can still look around.")
        + t("Morning Brief", "Every day 08:00 · Asia/Shanghai", [], "Every morning: prices, funding and OI for majors and your coins, your liquidation distances, and up to 3 headlines with sources.", "About 1 per day × about 23K tokens")
        + t("Risk Watch", "Checks every 5 minutes", ["Account and funding conditions are judged at each check."], "Watches your account every 5 minutes: any position within 10% of liquidation, margin ratio at 0.8, position changes, and adverse funding on coins you hold. Writes an explanation only when something fires.", "About 2 per day × about 13K tokens")
        + t("Trade Review", "Sunday 20:00 · Asia/Shanghai", [], "Every Sunday evening: your week’s fills, realized PnL, fees and funding by coin, plus up to 3 actionable observations.", "About 0.14 per day × about 12K tokens"), 16, 8)


def sign_in_body():
    # 现行 App screens/bot/BotTabViews.tsx「Sign in to Sigla」：有钱包、未登录 Sigla 用户会话
    return ('<div style="padding: 54px 18px 0"><h1 style="margin: 0; font-size: 20px; line-height: 26px; font-weight: 700">Bot</h1></div>'
            f'<div style="display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 236px 20px 0; text-align: center">'
            f'<span style="width: 49px; height: 49px; border-radius: 14px; background: var(--well); display: flex; align-items: center; justify-content: center">{icon("key-outline", 24, "var(--text-3)")}</span>'
            f'<span style="margin-top: 4px; font-size: 16px; font-weight: 700">Sign in to Sigla</span>'
            f'<span style="font-size: 14px; line-height: 19px; color: var(--muted-foreground)">Sign once with your current wallet to use Bot. The sign-in lasts up to 30 days and can’t trade or move funds.</span>'
            f'<div style="align-self: stretch; margin-top: 16px; height: 48px; border-radius: 12px; background: var(--card); display: flex; align-items: center; gap: 10px; padding: 0 14px">{icon("wallet-outline", 16, "var(--muted-foreground)")}{mono("0x7fea…d824", 14, 600)}</div>'
            + '<div style="align-self: stretch; margin-top: 8px">' + link(BOT, "Continue with current wallet", imp("Button", "100%,48px", variant="accent", size="lg", full="{{ yes }}", label="Continue with current wallet")) + "</div></div>")


FILES = {
    BOT: screen("Bot", bot_body() + composer(), tab="Bot"),
    SWITCHER: sheet("Switch bot", BOT, switcher_body(), BOT),
    FORM: sheet("New bot", BOT, form_body(), BOT),
    SIGNED_OUT: screen("Bot · Signed out", signed_out_body(), tab="Bot"),
    SIGN_IN: screen("Bot · Sign in to Sigla", sign_in_body(), tab="Bot"),
    SETTINGS: screen("Bot settings", settings_body(), tab=None),
    ROUTINES: screen("Routines", routines_body(), tab=None),
    ROUTINE: screen("Routine", routine_body(), tab=None),
    ROUTINE_FORM: screen("New routine", routine_form_body(), tab=None),
    TEMPLATES: screen("Templates", templates_body(), tab=None),
}
for fn, html in FILES.items():
    open(f"{OUT}/{fn}", "w", encoding="utf-8").write(html)
print(len(FILES), "screens")
