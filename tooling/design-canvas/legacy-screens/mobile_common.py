"""Sigla Design mobile 屏生成器的共用件：kit 引用、跳转覆盖层、屏 / 弹层外壳（ADR-0193）。"""
SANS = '&quot;Hanken Grotesk&quot;, system-ui, sans-serif'
MONO = '&quot;JetBrains Mono&quot;, ui-monospace, monospace'


def imp(name, hint, **attrs):
    a = " ".join(f'{k.replace("_", "-")}="{v}"' for k, v in attrs.items())
    return f'<dc-import name="Mobile{name}" {a} hint-size="{hint}"></dc-import>'


def link(href, label, inner, style=""):
    """把 kit 组件包成可跳转区域：外层定位，透明 <a> 盖在上面接点击。"""
    return (f'<div style="position: relative; {style}">{inner}'
            f'<a href="{href}" aria-label="{label}" style="position: absolute; inset: 0"></a></div>')


def icon(name, size=16, color="var(--muted-foreground)", weight=None):
    w = f' weight="{weight}"' if weight else ""
    return f'<dc-import name="MobileIcon" icon-name="{name}" size="{size}" color="{color}"{w} hint-size="{size}px,{size}px"></dc-import>'


def coin(letter, color, size=32):
    return (f'<span style="width: {size}px; height: {size}px; flex-shrink: 0; border-radius: 999px; background: {color}; color: #ffffff; '
            f'display: flex; align-items: center; justify-content: center; font-size: {round(size * 0.38)}px; font-weight: 700">{letter}</span>')


def screen(title, body, tab="Trade", footer="", gate=False):
    tabbar = (f'<div style="position: absolute; left: 0; right: 0; bottom: 24px">{imp("TabBar", "100%,62px", active=tab)}</div>'
              if tab else "")
    pad = 110 if tab else (96 if footer else 24)
    gate_prop = ('"tradingEnabled":{"editor":"boolean","default":true},'
                 '"lastTick":{"editor":"enum","options":["up","down","flat"],"default":"up"},') if gate else ""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mobile · {title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="ds/berth/tokens.css">
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;display=swap">
<style>body{{margin:0}}</style>
</helmet>
<div data-theme="{{{{ theme }}}}" style="position: relative; width: 402px; height: 874px; overflow: hidden; background: var(--background); color: var(--foreground); font-family: {SANS}">
<div style="position: absolute; inset: 0; overflow-y: auto; padding-bottom: {pad}px">
{body}
</div>
{footer}
{tabbar}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"theme":{{"editor":"enum","options":["mobile-dark","mobile-light"],"default":"mobile-dark"}},{gate_prop}"$preview":{{"width":402,"height":874}}}}'>
class Component extends DCLogic {{
  renderVals() {{ return {{ theme: this.props.theme ?? 'mobile-dark', yes: true, no: false, enabled: this.props.tradingEnabled ?? true, notEnabled: !(this.props.tradingEnabled ?? true), tickColor: ({{ up: 'var(--long)', down: 'var(--short)', flat: 'var(--foreground)' }})[this.props.lastTick ?? 'up'] }}; }}
}}
</script>
</body>
</html>
"""


def sheet(title, base, body, close_href, header=True):
    """弹层：底下是所在屏（只作背景），scrim 遮罩，sheet 贴底；把手 40×4、上沿 rad-sheet 20、SheetHeader 开头。"""
    inner = f"""<div style="position: absolute; inset: 0; pointer-events: none"><dc-import name="{base[:-8]}" theme="{{{{ theme }}}}" hint-size="402px,874px"></dc-import></div>
<a href="{close_href}" aria-label="Close" style="position: absolute; inset: 0; background: var(--scrim)"></a>
<div role="dialog" aria-label="{title}" style="position: absolute; left: 0; right: 0; bottom: 0; max-height: 820px; overflow-y: auto; background: var(--background); border-radius: var(--rad-sheet) var(--rad-sheet) 0 0; padding-bottom: 34px">
<div style="display: flex; justify-content: center; padding: 8px 0 2px"><span style="width: 40px; height: 4px; border-radius: 4px; background: var(--text-3)"></span></div>
{link(close_href, "Close " + title, imp("SheetHeader", "100%,52px", title=title)) if header else ""}
<div style="padding: 4px 16px 0; display: flex; flex-direction: column; gap: 12px">
{body}
</div>
</div>"""
    return screen(title, "", tab=None, footer=inner)


# ---------------- 共用块 ----------------

def kv(label, value, tone="default", info=False):
    extra = {"info": "{{ yes }}"} if info else {}
    return imp("Row", "100%,16px", label=label, value=value, size="xs", tone=tone, **extra)




def mono(text, size=14, weight=600, color="var(--foreground)"):
    return f'<span style="font-family: {MONO}; font-size: {size}px; font-weight: {weight}; color: {color}">{text}</span>'


def cap(text):
    return f'<span style="font-size: 11px; line-height: 14px; color: var(--text-3)">{text}</span>'


def back_header(title, back, border=False):
    b = "border-bottom: 1px solid var(--hair);" if border else ""
    return (f'<div style="padding: 54px 18px 10px; display: flex; align-items: center; gap: 10px; {b}">'
            + link(back, "Back", imp("IconButton", "36px,36px", icon="arrow-back", size="36", tone="strong", label="Back"), "margin-left: -9px")
            + f'<h1 style="margin: 0; font-size: 20px; line-height: 26px; font-weight: 700">{title}</h1></div>')


def card(inner, pad=16, gap=10, bg="var(--card)"):
    return f'<div style="padding: {pad}px; border-radius: var(--rad-card); background: {bg}; display: flex; flex-direction: column; gap: {gap}px">{inner}</div>'
