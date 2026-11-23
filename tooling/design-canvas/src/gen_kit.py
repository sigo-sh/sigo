"""生成 Sigla Design 的 Mobile kit 组件 artboard（ADR-0193 决策 2）。

每个组件 = 一个 Mobile<Name>.dc.html，名称对齐 apps/mobile/src/ui，尺寸 / 圆角 / 配色取自其源码与设计系统 token。
dc-import 不传子内容，所以组件只收 props；容器（Card / Sheet / SettingsGroup …）改收结构化内容 props（blocks / rows / actions），示例页另留手搭样板。
用法：python3 -I gen_kit.py <canvas project 目录>
"""
import json
import math
import re
import sys
from pathlib import Path

OUT = sys.argv[1]

# 尺寸单一出处：packages/design-tokens 的 IOS_METRICS / CONTROL_HEIGHTS.mobile（pnpm tokens:generate 产出，ADR-0228 决策 5）
_M = json.loads((Path(__file__).parent / "kit-metrics.generated.json").read_text())
IOS = _M["ios"]
CTL = _M["control"]

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mobile kit · {title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="ds/berth/tokens.css">
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;display=swap">
<style>body{{margin:0}}</style>
</helmet>
{markup}
</x-dc>
<script type="application/json" data-kit-contract>{contract}</script>
<script type="text/x-dc" data-dc-script data-props='{props}'>
const SANS = '"Hanken Grotesk", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
// 圆角三类（ADR-0203 决策 5）：固定高度控件 capsule = h/2；容器与输入外壳取 rad 具名档 token
const capsule = (h) => h / 2;
// iOS 27 实测尺寸与按钮三档高（design-tokens 生成，同 canvas 的 --ios-* / --control-mobile-*）
const IOS = {ios};
const CTL = {ctl};
const css = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => k + ': ' + v).join('; ');
class Component extends DCLogic {{
{body}
}}
</script>
</body>
</html>
"""


def props(d, w, h):
    d = dict(d)
    d["$preview"] = {"width": w, "height": h}
    s = json.dumps(d, ensure_ascii=False)
    assert "'" not in s and "&" not in s, s
    return s


C = {}

# ---------- 契约（ADR-0228 决策 6）：kit 声明「对应 src/ui 哪个导出 + 各 prop 取值集」，scripts/design-kit-contract.mjs 与代码比对 ----------
# 契约从各组件的 data-props 自动推：enum → 取值数组（去掉空串），boolean → "boolean"，其余（text / range / 自由类型）无取值集不进契约。
# 图标槽（选项恰为 ICONS 全集）记 "IconName"，全集只在 MobileIcon 的 name 里列一次。
# 默认导出名 = 板名；src/ui 没有对应导出的板在 NO_EXPORT 里（整件待实现，对账输出「代码待跟进」，不红）。
# KIT_PROP_AS：kit 调节项名与代码 prop 名不同时的映射（契约一律写代码里的 prop 名）。
# MarketGroupCard：业务卡（apps/mobile screens/messages/group/MarketGroupCard.tsx），不在 src/ui；四个屏共用才进 kit（SIGLA-2316）
# AvatarTrigger：抽屉头像触发件（ADR-0286 §4），读账户 / 通知 / 待签名数据，不进 src/ui；四个 tab 根页共用才进 kit（SIGLA-2349）
NO_EXPORT = {"TabBar", "ThemeSwitch", "MarketGroupCard", "AvatarTrigger"}
KIT_PROP_AS = {
    "Icon": {"iconName": "name"},
    "IconButton": {"icon": "name"},
    "ChatBubble": {"role": "sender"},
    "ErrorCard": {"retrying": "isRetrying"},
    "StatePanel": {"retrying": "isRetrying"},
}


def contract(name, props_decl):
    rename = KIT_PROP_AS.get(name, {})
    out = {}
    for k, v in props_decl.items():
        k = rename.get(k, k)
        if v.get("editor") == "boolean":
            out[k] = "boolean"
        elif v.get("editor") == "enum":
            opts = [o for o in v["options"] if o != ""]
            out[k] = "IconName" if opts == list(ICONS) and name != "Icon" else opts
    return json.dumps({"export": None if name in NO_EXPORT else name, "props": out}, ensure_ascii=False, sort_keys=True)

# Liquid Glass 近似（ADR-0203 决策 7 / 11）：canvas 只能 backdrop-filter，材质判官是 iOS 27 模拟器
# 玻璃控件近似：半透明 float + 模糊。浅色白底上半透明白整圆消失（SIGLA-1714），补 1px hair 内描边当玻璃边缘高光的替身；
# 不加投影——ADR-0203 决策 7 去掉自绘悬浮阴影。满宽玻璃栏（Header wrap）不描边。
GLASS_EDGE = "inset 0 0 0 1px var(--hair)"
GLASS_JS = "const GLASS = { background: 'color-mix(in oklch, var(--float) 70%, transparent)', 'backdrop-filter': 'blur(24px) saturate(1.8)', 'box-shadow': '" + GLASS_EDGE + "' };"

# ---------- Icon（键 = apps/mobile 的 IconName；iOS 字形 = SF Symbols，ADR-0203 决策 8 / SIGLA-1692） ----------
# 🔒 SF 名不在本文件另抄一份：从 App 的单一映射表 `apps/mobile/src/ui/foundation/iconName.ts`（ICON_SF_SYMBOLS）
# 与 tab 栏 `src/screens/navigation/TabsLayout.tsx`（NAV_ITEMS 的 `sf`）读出，生成时断言本表每个键都有对照。
# canvas 是 HTML，渲染不了真 SF Symbols（判官是模拟器，ADR-0203 决策 11）：下面的 path 是照 SF 字形画的 24×24 近似，
# 字符串 = 描边；{"fill": path} = 实心（evenodd 挖空），对应 SF 的 `.fill` 变体。渲染出的 svg 带 data-sf 标出真名。
# 自绘品牌字形（App 里也不是 SF）：tab-bot（Bot 头像）、tab-trade（看图键的 K 线蜡烛，App 的 NavIcons TradeIcon）。
_REPO = Path(__file__).resolve().parents[3]


def _read_sf_map():
    # 表体 = `ICON_SF_SYMBOLS = {` 到 `} as const` 之间；逐行取 `键: "值"`，注释行与格式变化不影响
    src = (_REPO / "apps/mobile/src/ui/foundation/iconName.ts").read_text()
    body = re.search(r"export const ICON_SF_SYMBOLS = \{(.*?)\n\} as const", src, re.S).group(1)
    return dict(re.findall(r'^\s*"?([a-z0-9-]+)"?: "([^"]+)",?\s*$', body, re.M))


def _read_tab_sf():
    # NAV_ITEMS 每项一个对象字面量：字段顺序、换行、注释都不假设，只认同一对象里的 name 与 sf
    src = (_REPO / "apps/mobile/src/screens/navigation/TabsLayout.tsx").read_text()
    items = re.search(r"const NAV_ITEMS = \[(.*?)\] as const", src, re.S).group(1)
    tabs = {}
    for obj in re.findall(r"\{([^{}]*)\}", items):
        name, sf = re.search(r'name: "([a-z]+)"', obj), re.search(r'sf: "([^"]+)"', obj)
        if name and sf:
            tabs[name.group(1)] = sf.group(1)
    return tabs


IOS_SF = _read_sf_map()
TAB_SF = _read_tab_sf()
BRAND_GLYPHS = {"tab-bot", "tab-trade"}

ICONS = {
    "arrow-back": "M15 5l-7 7 7 7",
    "close": "M6 6l12 12M18 6L6 18",
    "chevron-down": "M6 9l6 6 6-6",
    "chevron-expand": "M8 9l4-4 4 4M8 15l4 4 4-4",
    "chevron-forward": "M9 6l6 6-6 6",
    "search": "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
    "information-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01",
    "alert-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v6M12 16h.01",
    "warning-outline": "M12 3 2 20h20L12 3zM12 10v4M12 17h.01",
    "checkmark": "M5 12l5 5 9-10",
    "checkmark-circle": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM7 12.2l1.3-1.3 2.3 2.3 4.9-4.9 1.3 1.3-6.2 6.2z"},
    "ellipsis-horizontal": "M5 12h.01M12 12h.01M19 12h.01",
    "notifications-outline": "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4l2-2zM10 20a2 2 0 0 0 4 0",
    "notifications-off-outline": "M8.5 6.2A6 6 0 0 1 18 11v4M6 11v5l-2 2h12M10 20a2 2 0 0 0 4 0M3 3l18 18",
    "swap-horizontal": "M4 8h14l-3-3M20 16H6l3 3",
    "copy-outline": "M9 9h11v11H9zM5 15H4V4h11v1",
    "add": "M12 5v14M5 12h14",
    "time-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
    "eye-outline": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    "share-outline": "M12 3v12M8 7l4-4 4 4M5 13v7h14v-7",
    "wallet-outline": "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l13-3v3M16 13.5h.01",
    "settings-outline": "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
    "star": {"fill": "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3z"},
    # 群头像 / Discover groups 入口（apps/mobile GroupListRow 用 Ionicons people-outline，SIGLA-2315）
    "people-outline": "M9 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.7.8 2.7 2.6 3 5.2",
    "person-circle-outline": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 7a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5.5 18.5c1.5-2 3.8-3 6.5-3s5 1 6.5 3",
    "download-outline": "M12 3v12M7 10l5 5 5-5M4 17v3h16v-3",
    "alarm-outline": "M12 6a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 9v4l2.5 2M4 5l3-2.5M20 5l-3-2.5",
    "create-outline": "M4 20h4L19 9l-4-4L4 16zM14 6l4 4M13 20h7",
    "chatbubbles-outline": "M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM17 9h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v3l-4-3h-4a2 2 0 0 1-2-2",
    "reader-outline": "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h8M8 12h8M8 16h5",
    "alert-circle": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM11 6.8h2v7h-2zM11 15.4h2v2.1h-2z"},
    "ellipse-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "logo-bitcoin": "M9 4v16M13 4v2M13 18v2M7 6h7.5a3 3 0 0 1 0 6H7M7 12h8.5a3 3 0 0 1 0 6H7",
    "layers-outline": "M12 3 2 8l10 5 10-5-10-5zM2 13l10 5 10-5M2 17.5l10 5 10-5",
    "hardware-chip-outline": "M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4",
    "open-outline": "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
    "cloud-outline": "M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z",
    "cloud-offline-outline": "M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18zM4 4l16 16",
    "document-text-outline": "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
    "shield-checkmark-outline": "M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3zM9 12l2 2 4-4",
    "key-outline": "M7.5 11a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.7 12.3L21 2M17.5 5.5l3 3M14.8 8.2l2.5 2.5",
    "arrow-down": "M12 5v14M6 13l6 6 6-6",
    "arrow-up": "M12 19V5M6 11l6-6 6 6",
    "swap-vertical": "M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4",
    "eye-off-outline": "M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.3 3.9M6.2 6.2C3.7 7.9 2 12 2 12s4 7 10 7c1.8 0 3.4-.5 4.8-1.2",
    "pencil": "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
    "trash-outline": "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
    "lock-closed-outline": "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
    "ellipsis-vertical": "M5 12h.01M12 12h.01M19 12h.01",
    "scan-outline": "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2",
    "qr-code-outline": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2",
    "tab-bot": "M7 8h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM12 4v4M9 13h.01M15 13h.01",
    "tab-trade": "M8 3v4M8 17v4M16 3v6M16 15v6M5 7h6v10H5zM13 9h6v6h-6z",
    "stop": {"fill": "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"},
    "file-tray-outline": "M4 13l2.5-8h11L20 13v6H4zM4 13h4.5a3.5 3.5 0 0 0 7 0H20",
    "options-outline": "M4 7h9M17 7h3M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM4 12h3M11 12h9M9 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM4 17h11M19 17h1M17 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
    "stats-chart-outline": "M5 20v-8h3v8zM10.5 20V5h3v15zM16 20V9h3v11z",
    "trending-up-outline": "M3 17l6-6 4 4 8-8M15 7h6v6",
    "sparkles": {"fill": "M10 4.5Q11 11.5 18 13Q11 14.5 10 21.5Q9 14.5 2 13Q9 11.5 10 4.5zM17.5 2Q18 5.5 21 6Q18 6.5 17.5 10Q17 6.5 14 6Q17 5.5 17.5 2z"},
    "chart.line.uptrend.xyaxis.circle.fill": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM6.6 15.2l3.6-3.6 2.6 2.6 3.7-3.7-1.3-1.3H17.8v3.1l-1.2-1.2-3.8 3.8-2.6-2.6-2.5 2.5z"},
    "arrow.left.arrow.right.circle.fill": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM7 8.75h6.5v1.5H7zM13.5 7l3.5 2.5-3.5 2.5zM10.5 13.75H17v1.5h-6.5zM10.5 12L7 14.5l3.5 2.5z"},
    "safari.fill": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z"},
    # 私信（SIGLA-2139 / 2140 / 2144 / 2148）：消息右滑回复、会话置顶、附图入口、头部菜单屏蔽
    "arrow-undo-outline": "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
    "pin": {"fill": "M9 2h6a1 1 0 0 1 1 1.2L15 8.4l3.3 3.3a1 1 0 0 1 .3.7V14a1 1 0 0 1-1 1h-4.85v6.2L12 22l-.75-.8V15H6.4a1 1 0 0 1-1-1v-1.6a1 1 0 0 1 .3-.7L9 8.4 8 3.2A1 1 0 0 1 9 2z"},
    "pin-outline": "M9 3h6l-1 5.5 3.5 3.5V14h-11v-2L10 8.5 9 3zM12 14v7",
    "add-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8 12h8",
    "remove-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12h8",
    # 桌面节点（SIGLA-2262）：电脑详情「最近活动」的接入 / 远程关开关 / 审批手机变化，与 DesktopNodeActivityGroup 同名
    "laptop-outline": "M5 6h14a1 1 0 0 1 1 1v9H4V7a1 1 0 0 1 1-1zM2 18.5h20",
    "phone-portrait-outline": "M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 5.5h2",
    "close-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6",
    # 桌面节点线程卡（SIGLA-2262 第 2 批）：网页卡 / 文件卡 / 确认状态卡 / 后台命令卡，与 mobile BotDesktopCards 同名
    "globe-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9s1.3-6.4 3.8-9z",
    "folder-open-outline": "M3 18V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2M3 18l2.6-7.2a1 1 0 0 1 .9-.8H21l-2.6 7.2a1 1 0 0 1-.9.8H3z",
    "ban-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8",
    "timer-outline": "M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v4l2.5 2M10 2.5h4",
    "terminal-outline": "M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM7 9.5l3 2.5-3 2.5M12.5 15H17",
    "checkmark-circle-outline": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.2l2.7 2.7L16.2 9.4",
    "person.crop.circle.fill": {"fill": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 6.2a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6zM6.6 17.7c1.4-1.9 3.3-2.9 5.4-2.9s4 1 5.4 2.9a7.6 7.6 0 0 1-10.8 0z"},
}
# 底部 tab 栏（MobileTabBar）用 SF 名作键：iOS tab 图标就是这几个 SF 实心符号，App 侧无 Ionicons 名
TAB_ICONS = {"Bot": TAB_SF["bot"], "Trade": TAB_SF["trade"], "Account": TAB_SF["portfolio"]}
# 已退役 tab（Markets / Explore，SIGLA-2081 底栏收成三项）的 SF 字形：canvas 旧屏仍可能引用，保留原名映射
RETIRED_TAB_GLYPHS = {"chart.line.uptrend.xyaxis.circle.fill", "safari.fill"}
ICON_SF = {k: IOS_SF.get(k, k if k in TAB_ICONS.values() or k in RETIRED_TAB_GLYPHS else "") for k in ICONS}
_unmapped = [k for k in ICONS if k not in IOS_SF and k not in TAB_ICONS.values() and k not in BRAND_GLYPHS and k not in RETIRED_TAB_GLYPHS]
assert not _unmapped, f"kit 图标在 App 映射表里没有 SF 对照：{_unmapped}（先在 apps/mobile/src/ui/foundation/iconName.ts 补一行）"
_missing_tab = [v for v in TAB_ICONS.values() if v not in ICONS]
assert not _missing_tab, f"tab 栏 SF 符号缺 kit 字形：{_missing_tab}"
C["Icon"] = dict(
    title="Icon",
    w=24, h=24,
    props={"iconName": {"editor": "enum", "options": list(ICONS), "default": "chevron-down"},
           "size": {"editor": "int", "default": 16, "min": 8, "max": 48},
           "color": {"editor": "color", "default": "#a1a5ab"},
           "weight": {"editor": "float", "default": 2}},
    markup='<svg width="{{ size }}" height="{{ size }}" viewBox="0 0 24 24" data-sf="{{ sf }}" aria-hidden="true" style="{{ style }}"><path d="{{ d }}" fill="{{ fill }}" fill-rule="evenodd" stroke="{{ stroke }}" stroke-width="{{ weight }}" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
    body="  renderVals() {\n    // apps/mobile/src/ui/primitives/icon/Icon(.ios).tsx — iOS SF Symbols（data-sf 为真名）· Android Ionicons\n    const ICONS = " + json.dumps(ICONS) + ";\n    const SF = " + json.dumps(ICON_SF) + """;
    const name = ICONS[this.props.iconName] === undefined ? 'chevron-down' : this.props.iconName;
    const glyph = ICONS[name];
    const solid = typeof glyph === 'object';
    const dots = name === 'ellipsis-horizontal' || name === 'ellipsis-vertical';
    return { size: this.props.size ?? 16, sf: SF[name], d: solid ? glyph.fill : glyph, fill: solid ? 'currentColor' : 'none', stroke: solid ? 'none' : 'currentColor', weight: dots ? 3.2 : (this.props.weight ?? 2), style: css({ display: 'block', 'flex-shrink': 0, color: this.props.color ?? 'var(--muted-foreground)' }) };
  }""",
)

# iOS UIActivityIndicatorView medium 的辐条形：8 根圆头辐条，透明度顺时针递减。canvas 画静帧（动效判官是模拟器）
_SPOKES = "".join(
    f'<line x1="{12 + 4.5 * math.sin(math.radians(i * 45)):.2f}" y1="{12 - 4.5 * math.cos(math.radians(i * 45)):.2f}" '
    f'x2="{12 + 9 * math.sin(math.radians(i * 45)):.2f}" y2="{12 - 9 * math.cos(math.radians(i * 45)):.2f}" stroke-opacity="{1 - i * 0.11:.2f}"></line>'
    for i in range(8))

# ---------- Button 已单独发布（MobileButton.dc.html），此处保持同一份实现 ----------
# 档位与变体 Button / HoldButton 共用（App 侧同源 foundation/buttonSize.ts）：档 → [高, 字号, 行高, 图标 / 转圈与文案间距]
BUTTON_SIZES = {"small": [CTL["small"], 12, 16, 4], "regular": [CTL["regular"], 14, 18, 6], "large": [CTL["large"], 16, 21, 8]}
BUTTON_VARIANTS = ["accent", "up", "down", "surface", "ghost", "danger", "link"]
C["Button"] = dict(
    title="Button", w=200, h=51,
    props={"label": {"editor": "text", "default": "Place Order"},
           "variant": {"editor": "enum", "options": BUTTON_VARIANTS, "default": "accent"},
           "size": {"editor": "enum", "options": ["small", "regular", "large"], "default": "large"},
           "full": {"editor": "boolean", "default": False},
           "disabled": {"editor": "boolean", "default": False},
           "loading": {"editor": "boolean", "default": False},
           "leftIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "rightIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "sub": {"editor": None, "tsType": "string"}},
    markup="""<button type="button" disabled="{{ inert }}" aria-busy="{{ loading }}" style="{{ style }}"><sc-if value="{{ loading }}" hint-placeholder-val="{{ false }}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" style="display: block; flex-shrink: 0">""" + _SPOKES + """</svg></sc-if><sc-if value="{{ hasLeftIcon }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="{{ leftIcon }}" size="{{ iconSize }}" color="{{ iconColor }}" hint-size="18px,18px"></dc-import></sc-if><span>{{ label }}</span><sc-if value="{{ hasSub }}" hint-placeholder-val="{{ false }}"><span style="{{ subStyle }}">{{ sub }}</span></sc-if><sc-if value="{{ hasRightIcon }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="{{ rightIcon }}" size="{{ iconSize }}" color="{{ iconColor }}" hint-size="18px,18px"></dc-import></sc-if></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/button/Button.tsx + foundation/buttonSize.ts — iOS controlSize 三档（ADR-0203 决策 5），一律胶囊；
    // 纯文字档（ghost / link）用强调色 --info（决策 4）。loading = 提交在途：文案前转圈（系统 ActivityIndicator 20pt，色随变体前景）、按不动，
    // 但保持变体本色（loading 压过 disabled 的置灰）
    const SIZE = """ + json.dumps(BUTTON_SIZES) + """;
    const VARIANT = { accent: ['var(--primary)', 'var(--primary-foreground)'], up: ['var(--long-fill)', 'var(--on-fill)'], down: ['var(--short-fill)', 'var(--on-fill)'], surface: ['var(--fill-2)', 'var(--foreground)'], ghost: ['transparent', 'var(--info)'], danger: ['var(--short-wash)', 'var(--short)'], link: ['transparent', 'var(--info)'] };
    const v = this.props.variant ?? 'accent';
    const [h, fs, lh, gap] = SIZE[this.props.size ?? 'large'] ?? SIZE.large;
    const bare = v === 'ghost' || v === 'link';
    const loading = !!this.props.loading;
    const disabled = !!this.props.disabled && !loading;
    const [bg, fg] = VARIANT[v] ?? VARIANT.accent;
    const sub = this.props.sub ?? '';
    // leftIcon / rightIcon：图标随变体前景色，尺寸随档位 12 / 16 / 18（Button.tsx SIZE_ICON）；loading 时左图标让位给转圈
    const leftIcon = this.props.leftIcon ?? '', rightIcon = this.props.rightIcon ?? '';
    const iconSize = { small: 12, regular: 16, large: 18 }[this.props.size ?? 'large'] ?? 18;
    return {
      label: this.props.label ?? 'Place Order', sub, hasSub: !!sub, loading, inert: disabled || loading,
      leftIcon, rightIcon, hasLeftIcon: !!leftIcon && !loading, hasRightIcon: !!rightIcon, iconSize, iconColor: disabled ? 'var(--disabled-text)' : fg,
      style: css({ height: h + 'px', 'box-sizing': 'border-box', padding: '0 ' + (bare ? 0 : 12) + 'px', border: 'none', 'border-radius': capsule(h) + 'px', background: disabled && !bare ? 'var(--fill-2)' : bg, color: disabled ? 'var(--disabled-text)' : fg, 'font-family': SANS, 'font-size': fs + 'px', 'line-height': lh + 'px', 'font-weight': 700, 'letter-spacing': '-0.01em', 'white-space': 'nowrap', display: 'inline-flex', 'flex-direction': sub ? 'column' : 'row', 'align-items': 'center', 'justify-content': 'center', gap: sub ? '1px' : gap + 'px', width: this.props.full ? '100%' : 'auto' }),
      subStyle: css({ 'font-family': MONO, 'font-size': '11px', 'line-height': '14px', 'font-weight': 500 }),
    };
  }""",
)

C["IconButton"] = dict(
    title="IconButton", w=40, h=40,
    props={"icon": {"editor": "enum", "options": list(ICONS), "default": "ellipsis-horizontal"},
           "size": {"editor": "int", "default": 40, "min": 24, "max": 48},
           "tone": {"editor": "enum", "options": ["muted", "strong", "active", "disabled"], "default": "muted"},
           "badge": {"editor": "boolean", "default": False},
           "label": {"editor": "text", "default": "More"}},
    markup="""<button type="button" aria-label="{{ label }}" style="{{ style }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="{{ iconSize }}" color="{{ color }}" hint-size="20px,20px"></dc-import><sc-if value="{{ badge }}" hint-placeholder-val="{{ false }}"><span style="{{ badgeStyle }}"></span></sc-if></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/icon-button/IconButton.tsx — 圆形（capsule）；激活态用中性 --primary（选中态不用品牌青，ADR-0203 修订 2026-10-29）
    const s = this.props.size ?? 40;
    const TONE = { muted: 'var(--muted-foreground)', strong: 'var(--foreground)', active: 'var(--primary)', disabled: 'var(--text-3)' };
    return {
      label: this.props.label ?? 'More', icon: this.props.icon ?? 'ellipsis-horizontal', iconSize: 20, color: TONE[this.props.tone ?? 'muted'], badge: !!this.props.badge,
      style: css({ position: 'relative', width: s + 'px', height: s + 'px', 'border-radius': capsule(s) + 'px', border: 'none', background: 'transparent', padding: 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      badgeStyle: css({ position: 'absolute', top: '8px', right: '9px', width: '5.25px', height: '5.25px', 'border-radius': '999px', background: 'var(--primary)' }),
    };
  }""",
)

C["GlassIconButton"] = dict(
    title="GlassIconButton", w=44, h=44,
    props={"icon": {"editor": "enum", "options": list(ICONS), "default": "close"},
           "variant": {"editor": "enum", "options": ["glass", "prominent"], "default": "glass"},
           "disabled": {"editor": "boolean", "default": False},
           "label": {"editor": "text", "default": "Close"}},
    markup="""<button type="button" aria-label="{{ label }}" disabled="{{ disabled }}" style="{{ style }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="22" weight="2.4" color="{{ color }}" hint-size="22px,22px"></dc-import></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/glass-icon-button/GlassIconButton.tsx — iOS 26+ SwiftUI glass / glassProminent 圆按钮（SF Symbol）；
    // 几何 = 系统栏按钮的视觉玻璃圆 44×44（iOS 27 像素量，FINDINGS §8.1 / SIGLA-1724；代码 = 默认档 + label 定框 30），字形随之等比放大。prominent 填充用中性 primary（ADR-0203 决策 4：主操作不用品牌青）
    // 玻璃只能 backdrop-filter 近似，材质判官是 iOS 27 模拟器（ADR-0203 决策 11）；iOS < 26 / Android App 走各自 JS 件
    """ + GLASS_JS + """
    const prominent = (this.props.variant ?? 'glass') === 'prominent';
    const disabled = !!this.props.disabled;
    const bg = disabled ? { background: 'var(--fill-2)' } : prominent ? { background: 'var(--primary)' } : GLASS;
    return {
      label: this.props.label ?? 'Close', icon: this.props.icon ?? 'close', disabled,
      color: disabled ? 'var(--disabled-text)' : prominent ? 'var(--primary-foreground)' : 'var(--foreground)',
      style: css(Object.assign({ width: 'var(--ios-bar-button)', height: 'var(--ios-bar-button)', 'border-radius': capsule(IOS['bar-button']) + 'px', border: 'none', padding: 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'flex-shrink': 0 }, bg)),
    };
  }""",
)

C["BackButton"] = dict(
    title="BackButton", w=44, h=44,
    props={},
    markup="""<button type="button" aria-label="Back" style="{{ style }}"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="{{ glyph }}"><path d="M15.5 3.5l-8 8.5 8 8.5"></path></svg></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/back-button/BackButton.tsx — iOS 26+ = GlassIconButton + SF Symbol chevron.backward（视觉 44×44 玻璃圆，FINDINGS §8.1 / SIGLA-1724）；
    // 页头返回归原生导航栏（MobileHeader back），本件只用在页头之外（多段 sheet 的「回上一段」）
    """ + GLASS_JS + """
    return {
      style: css(Object.assign({ width: 'var(--ios-bar-button)', height: 'var(--ios-bar-button)', 'border-radius': capsule(IOS['bar-button']) + 'px', border: 'none', padding: 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center', color: 'var(--foreground)' }, GLASS)),
      glyph: css({ display: 'block', 'margin-left': '-2px' }),
    };
  }""",
)

C["CardButton"] = dict(
    title="CardButton", w=160, h=35,
    props={"label": {"editor": "text", "default": "Deposit"},
           "size": {"editor": "enum", "options": ["md", "sm"], "default": "md"},
           "tone": {"editor": "enum", "options": ["default", "short"], "default": "default"},
           "icon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""}},
    markup="""<button type="button" style="{{ style }}"><sc-if value="{{ hasIcon }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="16" color="{{ color }}" hint-size="16px,16px"></dc-import></sc-if><span>{{ label }}</span></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/card-button/CardButton.tsx — 两档同为 iOS regular 34.33 胶囊，只差排布（ADR-0203）
    const md = (this.props.size ?? 'md') === 'md';
    const color = this.props.tone === 'short' ? 'var(--short)' : 'var(--muted-foreground)';
    return {
      label: this.props.label ?? 'Deposit', icon: this.props.icon ?? '', hasIcon: !!this.props.icon, color,
      style: css({ height: 'var(--control-mobile-regular)', 'border-radius': capsule(CTL.regular) + 'px', width: md ? '100%' : 'auto', padding: md ? '0' : '0 12px', border: 'none', background: 'var(--fill-2)', color, 'font-family': SANS, 'font-size': '14px', 'line-height': '18px', 'font-weight': 700, display: 'flex', 'align-items': 'center', 'justify-content': 'center', gap: '6px' }),
    };
  }""",
)

C["Field"] = dict(
    title="Field", w=240, h=52,
    props={"label": {"editor": "text", "default": "Price"},
           "value": {"editor": "text", "default": "102,438.5"},
           "unit": {"editor": "text", "default": ""},
           "size": {"editor": "enum", "options": ["md", "sm", "ticket", "auth"], "default": "md"},
           "mono": {"editor": "boolean", "default": True},
           "secure": {"editor": "boolean", "default": False},
           "onValue": {"editor": None, "tsType": "(value: string) => void"}},
    markup="""<label style="{{ box }}"><span style="{{ col }}"><span style="{{ labelStyle }}">{{ label }}</span><input type="{{ inputType }}" value="{{ value }}" aria-label="{{ label }}" onChange="{{ edit }}" onFocus="{{ focus }}" onBlur="{{ blur }}" style="{{ valueStyle }}"></span><sc-if value="{{ secure }}" hint-placeholder-val="{{ false }}"><button type="button" aria-label="{{ revealLabel }}" onClick="{{ toggleReveal }}" style="{{ eyeStyle }}"><dc-import name="MobileIcon" icon-name="{{ eyeIcon }}" size="18" color="var(--muted-foreground)" hint-size="18px,18px"></dc-import></button></sc-if><sc-if value="{{ hasUnit }}" hint-placeholder-val="{{ false }}"><span style="{{ unitStyle }}">{{ unit }}</span></sc-if></label>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/field/Field.tsx — 浮动 label（ADR-0136）：空且未聚焦时 label 居中充当占位，聚焦或有值缩到 11px 置顶
    // 受控输入：可真打字；onValue（可选）把值回传给所在屏，供屏上联动（如按钮可用态）
    // secure：掩码输入（密码 / API key），右侧眼睛切换明文——对应 Input 的 secureTextEntry
    // 圆角 fixed 类（iOS 文本框不是胶囊，ADR-0203）：每档钉一个 rad 具名档
    const SIZE = { md: [52, 14, 16, 14, 'var(--rad-card)'], sm: [46, 13, 14, 14, 'var(--rad-xl)'], ticket: [48, 12, 16, 14, 'var(--rad-xl)'], auth: [56, 18, 16, 16, 'var(--rad-card)'] };
    const [h, px, vfs, lfs, rad] = SIZE[this.props.size ?? 'md'] ?? SIZE.md;
    const value = this.state.value ?? this.props.value ?? '';
    const filled = value !== '' || !!this.state.focused;
    const unit = this.props.unit ?? '';
    return {
      label: this.props.label ?? 'Price', value, filled, unit, hasUnit: !!unit,
      secure: !!this.props.secure, inputType: this.props.secure && !this.state.revealed ? 'password' : 'text',
      eyeIcon: this.state.revealed ? 'eye-off-outline' : 'eye-outline', revealLabel: this.state.revealed ? 'Hide' : 'Show',
      toggleReveal: () => this.setState({ revealed: !this.state.revealed }),
      eyeStyle: css({ border: 'none', background: 'transparent', padding: '4px', margin: '0 -4px 0 0', display: 'flex' }),
      edit: (e) => { const v = e.target.value; this.setState({ value: v }); if (this.props.onValue) this.props.onValue(v); },
      focus: () => this.setState({ focused: true }), blur: () => this.setState({ focused: false }),
      box: css({ height: h + 'px', 'box-sizing': 'border-box', width: '100%', 'border-radius': rad, background: 'var(--fill-2)', padding: '0 ' + px + 'px', display: 'flex', 'align-items': 'center', gap: (this.props.size ?? 'md') === 'md' ? '7px' : '3.5px', 'font-family': SANS }),
      col: css({ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', 'justify-content': 'center', gap: '1px' }),
      labelStyle: css({ color: 'var(--text-3)', 'font-weight': 500, 'font-size': (filled ? 11 : lfs) + 'px', 'line-height': filled ? '14px' : '18px' }),
      valueStyle: css({ border: 'none', outline: 'none', background: 'transparent', padding: 0, width: '100%', height: filled ? 'auto' : '0', color: 'var(--foreground)', 'font-family': this.props.mono === false ? SANS : MONO, 'font-weight': this.props.mono === false ? 600 : 700, 'font-size': vfs + 'px' }),
      unitStyle: css({ color: 'var(--foreground)', 'font-size': '14px', 'font-weight': 700, 'padding-left': '3.5px', 'white-space': 'nowrap' }),
    };
  }""",
)

C["TextareaField"] = dict(
    title="TextareaField", w=360, h=150,
    props={"label": {"editor": "text", "default": "What should this bot do?"},
           "placeholder": {"editor": "text", "default": "For example: watch my BTC position and warn me when margin gets tight."},
           "value": {"editor": "text", "default": ""},
           "maxLength": {"editor": "int", "default": 4000, "min": 0, "max": 10000},
           "variant": {"editor": "enum", "options": ["box", "grouped"], "default": "box"},
           "footer": {"editor": "text", "default": ""},
           "onValue": {"editor": None, "tsType": "(value: string) => void"}},
    markup="""<label style="{{ wrap }}"><span style="{{ labelStyle }}">{{ label }}</span><span style="{{ box }}"><sc-if value="{{ empty }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ ph }}">{{ placeholder }}</span></sc-if><textarea value="{{ value }}" aria-label="{{ label }}" maxLength="{{ max }}" onChange="{{ edit }}" style="{{ input }}"></textarea><sc-if value="{{ countInside }}" hint-placeholder-val="{{ false }}"><span style="{{ count }}">{{ countText }}</span></sc-if></span><sc-if value="{{ countOutside }}" hint-placeholder-val="{{ true }}"><span style="{{ count }}">{{ countText }}</span></sc-if><sc-if value="{{ hasFooter }}" hint-placeholder-val="{{ false }}"><span style="{{ footerStyle }}">{{ footer }}</span></sc-if></label>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/textarea-field/TextareaField.tsx — label 静态在框上方；给了上限就显示「已用 / 上限」
    // 占位文字用叠层 span 画（::placeholder 无法写 inline style，叠层才能走 token 色）
    // variant=grouped（SIGLA-1684）：HIG 分组形态——label 作全大写页眉、框用 --card、字数计收进卡片右下、可带分组注释（footer），度量与 SettingsGroup 的页眉 / 注释同一套
    const value = this.state.value ?? this.props.value ?? '';
    const max = this.props.maxLength ?? 4000;
    const grouped = this.props.variant === 'grouped';
    const footer = this.props.footer ?? '';
    const text = { 'font-family': SANS, 'font-size': '14px', 'line-height': '18px' };
    const pad = grouped ? ['12px', '14px', '8px'] : ['12px', '14px', '12px'];
    return {
      label: this.props.label ?? 'What should this bot do?', placeholder: this.props.placeholder ?? '', value, empty: value === '', max, countText: value.length + ' / ' + max,
      countInside: grouped && max > 0, countOutside: !grouped && max > 0, footer, hasFooter: grouped && !!footer,
      edit: (e) => { const v = e.target.value; this.setState({ value: v }); if (this.props.onValue) this.props.onValue(v); },
      wrap: css({ display: 'flex', 'flex-direction': 'column', gap: grouped ? '7px' : '5px', 'font-family': SANS }),
      labelStyle: css(grouped ? { 'padding': '0 16px', 'font-size': '12px', 'line-height': '16px', 'font-weight': 600, 'text-transform': 'uppercase', 'letter-spacing': '0.025em', color: 'var(--text-3)' } : { 'font-size': '12px', color: 'var(--muted-foreground)' }),
      box: css({ position: 'relative', display: 'block', 'min-height': grouped ? '0' : '98px', 'box-sizing': 'border-box', 'border-radius': 'var(--rad-card)', background: grouped ? 'var(--card)' : 'var(--fill-2)', padding: pad.join(' ') }),
      ph: css(Object.assign({ position: 'absolute', left: '14px', right: '14px', top: '12px', color: 'var(--text-3)', 'pointer-events': 'none' }, text)),
      input: css(Object.assign({ position: 'relative', display: 'block', width: '100%', 'min-height': grouped ? '110px' : '74px', 'max-height': '168px', border: 'none', outline: 'none', background: 'transparent', padding: 0, resize: 'none', color: 'var(--foreground)' }, text)),
      count: css({ display: 'block', 'text-align': 'right', 'align-self': 'flex-end', 'font-size': '11px', color: grouped ? 'var(--text-3)' : 'var(--muted-foreground)' }),
      footerStyle: css({ padding: '0 16px', 'font-size': '12px', 'line-height': '16px', color: 'var(--text-3)' }),
    };
  }""",
)

C["ChatComposer"] = dict(
    title="ChatComposer", w=402, h=60,
    props={"placeholder": {"editor": "text", "default": "Message your bot"},
           "sendLabel": {"editor": "text", "default": "Send"},
           "stopLabel": {"editor": "text", "default": "Stop"},
           "busy": {"editor": "boolean", "default": False},
           "attachment": {"editor": "enum", "options": ["none", "attached", "tooLarge"], "default": "none"},
           "attachmentName": {"editor": "text", "default": "positions.csv"},
           "attachmentSize": {"editor": "text", "default": "18 KB"}},
    markup="""<div style="{{ bar }}"><sc-if value="{{ hasFile }}" hint-placeholder-val="{{ false }}"><div style="{{ fileWrap }}"><span style="{{ chip }}"><dc-import name="MobileIcon" icon-name="document-text-outline" size="15" color="{{ chipIcon }}" hint-size="15px,15px"></dc-import><span style="{{ chipName }}">{{ fileName }}</span><span style="{{ chipSize }}">{{ fileSize }}</span><button type="button" aria-label="{{ removeLabel }}" style="{{ chipX }}"><dc-import name="MobileIcon" icon-name="close" size="12" color="var(--text-3)" hint-size="12px,12px"></dc-import></button></span><sc-if value="{{ tooLarge }}" hint-placeholder-val="{{ false }}"><span role="alert" style="{{ errStyle }}">Too large to upload. Files can be up to 25 MB.</span></sc-if><span style="{{ noteStyle }}">Your bot reads uploaded files, and they may show up in the chat. Don’t upload private keys or passwords.</span></div></sc-if><div style="{{ row }}"><span style="{{ box }}"><button type="button" aria-label="Upload a file" style="{{ attachStyle }}"><dc-import name="MobileIcon" icon-name="add-circle-outline" size="22" color="var(--muted-foreground)" hint-size="22px,22px"></dc-import></button><sc-if value="{{ empty }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ ph }}">{{ placeholder }}</span></sc-if><textarea value="{{ value }}" aria-label="{{ placeholder }}" rows="1" onChange="{{ edit }}" style="{{ input }}"></textarea><sc-if value="{{ idle }}" hint-placeholder-val="{{ true }}"><button type="button" aria-label="{{ sendLabel }}" disabled="{{ empty }}" onClick="{{ send }}" style="{{ roundStyle }}"><dc-import name="MobileIcon" icon-name="arrow-up" size="18" color="{{ sendColor }}" hint-size="18px,18px"></dc-import></button></sc-if></span><sc-if value="{{ busy }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileButton" variant="surface" size="large" left-icon="stop" label="{{ stopLabel }}" hint-size="96px,50.33px"></dc-import></sc-if></div></div>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/chat-composer/ChatComposer.tsx — 多行输入 + 发送 / 停止二态；空白草稿时发送键禁用（同 Button lg 的禁用色）
    // Bot 改版（借鉴 Grok）：控件层 Liquid Glass 胶囊，无自绘阴影（SIGLA-1690，canvas 以 backdrop-filter 近似，材质判官是 iOS 27 模拟器；
    // iOS < 26 App 退回 float 实色 + overlay 阴影），圆形发送键收进框内，无顶部分隔线，外层向上渐隐，自带底部安全区；busy 时右侧 surface Stop 键带 stop 图标
    const value = this.state.value ?? '';
    const empty = value.trim() === '';
    const busy = !!this.props.busy;
    const text = { 'font-family': SANS, 'font-size': '14px', 'line-height': '18px' };
    const sendColor = empty ? 'var(--disabled-text)' : 'var(--primary-foreground)';
    // 上传（Bot 云电脑，SIGLA-2212 §3.5）：框内左侧附件键（add-circle-outline，同私信附图入口）→ 上传进工作区；
    // attachment=attached 输入框上方出附件 chip + 安全提示；tooLarge 超 25 MB 拒绝（chip 描红 + 一行错误）
    const att = this.props.attachment ?? 'none';
    const tooLarge = att === 'tooLarge';
    return {
      hasFile: att !== 'none', tooLarge, fileName: this.props.attachmentName ?? 'positions.csv', fileSize: this.props.attachmentSize ?? '18 KB', removeLabel: 'Remove ' + (this.props.attachmentName ?? 'positions.csv'),
      chipIcon: tooLarge ? 'var(--short)' : 'var(--text-3)',
      fileWrap: css({ display: 'flex', 'flex-direction': 'column', gap: '6px', padding: '0 4px' }),
      chip: css({ 'align-self': 'flex-start', 'max-width': '100%', 'box-sizing': 'border-box', display: 'inline-flex', 'align-items': 'center', gap: '8px', height: '36px', padding: '0 4px 0 12px', 'border-radius': '18px', background: 'var(--card)', 'box-shadow': tooLarge ? 'inset 0 0 0 1px var(--short)' : 'none', 'font-family': SANS }),
      chipName: css({ 'min-width': 0, 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'font-size': '14px', 'line-height': '18px', 'font-weight': 600, color: 'var(--foreground)' }),
      chipSize: css({ 'flex-shrink': 0, 'font-size': '12px', color: 'var(--text-3)' }),
      chipX: css({ width: '28px', height: '28px', 'flex-shrink': 0, border: 'none', padding: 0, background: 'transparent', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      errStyle: css({ 'font-family': SANS, 'font-size': '13px', 'line-height': '17px', color: 'var(--short)' }),
      noteStyle: css({ 'font-family': SANS, 'font-size': '12px', 'line-height': '16px', color: 'var(--text-3)' }),
      attachStyle: css({ width: '36px', height: '36px', 'flex-shrink': 0, border: 'none', padding: 0, 'margin-left': '-10px', background: 'transparent', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      row: css({ display: 'flex', 'align-items': 'flex-end', gap: '8px' }),
      placeholder: this.props.placeholder ?? 'Message your bot', sendLabel: this.props.sendLabel ?? 'Send', stopLabel: this.props.stopLabel ?? 'Stop',
      value, empty, busy, idle: !busy, sendColor,
      edit: (e) => this.setState({ value: e.target.value }), send: () => this.setState({ value: '' }),
      bar: css({ display: 'flex', 'flex-direction': 'column', gap: '10px', padding: '20px 16px 34px', background: 'linear-gradient(transparent, var(--background) 45%)' }),
      box: css({ position: 'relative', flex: 1, 'min-height': '48px', 'box-sizing': 'border-box', 'border-radius': '24px', background: 'color-mix(in oklch, var(--float) 70%, transparent)', 'backdrop-filter': 'blur(24px) saturate(1.8)', 'box-shadow': '""" + GLASS_EDGE + """', padding: '6px 6px 6px 16px', display: 'flex', 'align-items': 'flex-end', gap: '8px' }),
      ph: css(Object.assign({ position: 'absolute', left: '50px', right: '50px', top: '15px', color: 'var(--text-3)', 'pointer-events': 'none', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }, text)),
      input: css(Object.assign({ position: 'relative', display: 'block', flex: 1, 'min-width': 0, 'max-height': '128px', 'align-self': 'center', border: 'none', outline: 'none', background: 'transparent', padding: 0, resize: 'none', color: 'var(--foreground)' }, text)),
      roundStyle: css({ width: '36px', height: '36px', 'flex-shrink': 0, border: 'none', padding: 0, 'border-radius': '999px', background: empty ? 'var(--fill)' : 'var(--primary)', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
    };
  }""",
)

C["ChatBubble"] = dict(
    title="ChatBubble", w=360, h=120,
    props={"role": {"editor": "enum", "options": ["bot", "user"], "default": "bot"},
           "text": {"editor": "text", "default": "HYPE has no liquidation price right now — cross margin covers it with your spot USDC."}},
    markup="""<div style="{{ wrap }}"><div style="{{ bubble }}"><sc-for list="{{ paras }}" as="p" hint-placeholder-count="2"><span style="{{ p.style }}">{{ p.text }}</span></sc-for></div></div>""",
    body="""  renderVals() {
    // Bot 聊天气泡（借鉴 Grok）：bot 左对齐 card 底、user 右对齐 primary 反色，圆角 22 无尾巴
    // 放在 chat 屏（data-surface=chat，浅灰底）里，card 为灰面板。气泡只装文字；结构化工具结果（持仓 / routine 提议）放气泡外全宽成卡。text 按换行分段，「# 」开头的段落为粗体小标题
    const user = this.props.role === 'user';
    const text = this.props.text ?? 'HYPE has no liquidation price right now — cross margin covers it with your spot USDC.';
    return {
      paras: text.split(/\\n+/).filter((s) => s.trim() !== '').map((s) => { const h = s.startsWith('# '); return { text: h ? s.slice(2) : s, style: css({ 'font-weight': h ? 700 : 400 }) }; }),
      wrap: css({ display: 'flex', 'justify-content': user ? 'flex-end' : 'flex-start', width: '100%' }),
      bubble: css({ 'max-width': user ? '78%' : '88%', 'box-sizing': 'border-box', padding: user ? '10px 16px' : '12px 16px', 'border-radius': '22px', background: user ? 'var(--primary)' : 'var(--card)', color: user ? 'var(--primary-foreground)' : 'var(--foreground)', display: 'flex', 'flex-direction': 'column', gap: '8px', 'font-family': SANS, 'font-size': '16px', 'line-height': user ? '23px' : '24px' }),
    };
  }""",
)

# ---------- BotAvatar（Bot 身份：交易主题形状 × 颜色；apps/mobile 尚未实现，Bot 实体待加 avatar 字段） ----------
# 每个形状一个纯色剪影 + 一对「K 线眼」（一高一矮两根圆角竖条，全套同尺寸，是 Sigla bot 的识别点）。轮廓只靠外形区分，26px 下仍可辨。
# 多段路径同向绕行取并集（circles 与 _rr_ccw 同向，_rr 与多边形同向，混用会出洞）；多边形靠同色 round-join 描边磨圆角。
def _circles(cs):
    return "".join(f"M{x - r} {y}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0Z" for x, y, r in cs)


def _gear(cx, cy, r, teeth=22, depth=3):
    pts = []
    for i in range(teeth * 2):
        a = math.pi * i / teeth
        rr = r if i % 2 == 0 else r - depth
        pts.append(f"{cx + rr * math.cos(a):.1f} {cy + rr * math.sin(a):.1f}")
    return "M" + "L".join(pts) + "Z"


def _rr(x1, y1, x2, y2, r):
    return f"M{x1 + r} {y1}H{x2 - r}A{r} {r} 0 0 1 {x2} {y1 + r}V{y2 - r}A{r} {r} 0 0 1 {x2 - r} {y2}H{x1 + r}A{r} {r} 0 0 1 {x1} {y2 - r}V{y1 + r}A{r} {r} 0 0 1 {x1 + r} {y1}Z"


def _rr_ccw(x1, y1, x2, y2, r):
    return f"M{x1 + r} {y1}A{r} {r} 0 0 0 {x1} {y1 + r}V{y2 - r}A{r} {r} 0 0 0 {x1 + r} {y2}H{x2 - r}A{r} {r} 0 0 0 {x2} {y2 - r}V{y1 + r}A{r} {r} 0 0 0 {x2 - r} {y1}Z"


def _poly(pts, rot=0):
    a = math.radians(rot)
    return "M" + "L".join(f"{50 + (x - 50) * math.cos(a) - (y - 50) * math.sin(a):.1f} {50 + (x - 50) * math.sin(a) + (y - 50) * math.cos(a):.1f}" for x, y in pts) + "Z"


# (路径, 圆角描边宽度, 体缩放 s, 体平移 tx/ty, 眼睛中心 ex/ey)。
# s/tx/ty 是视觉面积归一：剪影覆盖率统一到 viewBox 的 45%、最长边不超 92、bbox 居中（离线光栅量出后写死）；ex/ey 为归一后的坐标，眼睛不随体缩放
BOT_SHAPES = {
    "coin": (_gear(50, 50, 42), 3, 0.899, 5.03, 5.03, 50, 50),  # 硬币：齿边
    "candles": (_rr(8, 22, 50, 80, 10) + _rr(25, 6, 33, 28, 4) + _rr(25, 74, 33, 95, 4)
                + _rr(58, 42, 92, 74, 9) + _rr(71, 28, 79, 46, 4) + _rr(71, 70, 79, 88, 4), 0, 1.034, -1.69, -2.2, 28.3, 50.5),  # 一高一矮两根 K 线
    "bull": (_circles([(50, 52, 27)]) + _rr_ccw(28, 60, 72, 90, 15)
             + "M36 36C26 40 12 38 8 24C4 40 14 52 32 52Z" + "M68 52C86 52 96 40 92 24C88 38 74 40 64 36Z", 6, 1.005, -0.27, -7.31, 50, 45),  # 看涨：横弯双角 + 宽鼻
    "bear": (_circles([(50, 57, 33), (23, 28, 13), (77, 28, 13)]), 0, 1.022, -1.11, -3.67, 50, 54.6),  # 看跌
    "diamond": ("M30 20H70L90 42L50 88L10 42Z", 10, 1.018, -0.88, -4.95, 50, 39.8),  # diamond hands
    "rocket": ("M50 5C66 18 69 34 69 50V60L88 80V92L69 82H31L12 92V80L31 60V50C31 34 34 18 50 5Z", 6, 0.989, 0.54, 2.02, 50, 51.5),  # to the moon
    "bolt": ("M62 2L14 56H46L38 98L88 40H56Z", 10, 0.92, 3.08, 4.0, 50, 48.2),  # 快速成交
    "shield": ("M50 8L86 20V48C86 70 70 86 50 94C30 86 14 70 14 48V20Z", 8, 0.873, 6.33, 5.46, 50, 45.6),  # 风控
    "bell": ("M50 12C30 12 22 30 22 48V62L12 76H88L78 62V48C78 30 70 12 50 12Z" + _circles([(50, 84, 9), (50, 12, 6)]), 4, 1.011, -0.55, -0.04, 50, 47.5),  # 价格提醒
    "hourglass": ("M12 6H88V14L60 50L88 86V94H12V86L40 50L12 14Z", 10, 0.827, 8.65, 8.65, 50, 31),  # 定投 / Routine
    "pie": ("M46 54V16A38 38 0 1 0 84 54Z" + "M54 46V10A36 36 0 0 1 90 46Z", 4, 0.929, 4.47, 2.62, 41.6, 60.2),  # 资产组合
    "trend": (_poly([(6, 36), (54, 36), (54, 16), (94, 50), (54, 84), (54, 64), (6, 64)], -38), 10, 1.045, 2.18, -6.83, 61, 40.3),  # 上涨趋势
    "whale": ("M6 60C6 40 24 32 44 32C64 32 80 44 80 60C80 76 64 86 44 86C24 86 6 78 6 60Z"
              + "M68 64C76 56 80 46 80 36C74 32 69 26 68 18C75 20 81 24 84 29C87 22 93 18 100 17C98 26 93 32 88 35C88 47 84 58 76 68Z", 4, 0.958, 0.17, 0.65, 34.7, 54.3),  # 巨鲸
    "goldbar": ("M28 28H72L90 76H10Z", 10, 1.022, -1.11, -3.16, 50, 52),  # 金条：避险资产
    "coins": (_circles([(36, 40, 26), (58, 60, 32)]), 0, 1.016, -0.82, -3.87, 58.1, 57.1),  # 叠放的两枚币
}


def _lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    r, g, b = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


# 眼睛默认白；白眼对比度不足 3:1（图形对比底线）的浅填充换深色眼
def _eye(h):
    return "#ffffff" if 1.05 / (_lum(h) + 0.05) >= 3 else "#1f1a14"


# 色板 = Tailwind 500 档，色相铺满、饱和度统一（不再避开 long / short 语义色相）。顺序即选择器的 2×6 排布：暖 → 冷 → 中性
BOT_COLORS = {name: (h, _eye(h)) for name, h in {
    "red": "#ef4444", "orange": "#f97316", "amber": "#fbbf24", "green": "#22c55e", "teal": "#14b8a6", "cyan": "#06b6d4",
    "blue": "#3b82f6", "indigo": "#6366f1", "violet": "#8b5cf6", "fuchsia": "#d946ef", "pink": "#ec4899", "slate": "#64748b",
}.items()}
C["BotAvatar"] = dict(
    title="BotAvatar", w=64, h=64,
    props={"shape": {"editor": "enum", "options": list(BOT_SHAPES), "default": "coin"},
           "color": {"editor": "enum", "options": list(BOT_COLORS), "default": "blue"},
           "size": {"editor": "int", "default": 64, "min": 16, "max": 160}},
    markup="""<svg width="{{ size }}" height="{{ size }}" viewBox="0 0 100 100" aria-hidden="true" style="display: block; flex-shrink: 0"><g transform="{{ body }}"><path d="{{ d }}" fill="{{ fill }}" stroke="{{ fill }}" stroke-width="{{ round }}" stroke-linejoin="round"></path></g><g transform="{{ eyes }}"><rect x="37" y="37" width="9" height="19" rx="4.5" fill="{{ eye }}"></rect><rect x="54" y="44" width="9" height="12" rx="4.5" fill="{{ eye }}"></rect></g></svg>""",
    body="  renderVals() {\n    const SHAPES = " + json.dumps(BOT_SHAPES) + ";\n    const COLORS = " + json.dumps(BOT_COLORS) + """;
    const shape = SHAPES[this.props.shape] ? this.props.shape : 'coin';
    const [d, round, s, tx, ty, ex, ey] = SHAPES[shape];
    const [fill, eye] = COLORS[this.props.color] ?? COLORS.blue;
    return { size: this.props.size ?? 64, d, round, fill, eye, body: 'translate(' + tx + ' ' + ty + ') scale(' + s + ')', eyes: 'translate(' + (ex - 50) + ' ' + (ey - 46.5) + ')' };
  }""",
)

C["ChatAssetCard"] = dict(
    title="ChatAssetCard", w=370, h=56,
    props={"badge": {"editor": "text", "default": "HY"}, "badgeColor": {"editor": "color", "default": "#2bd4a3"},
           "title": {"editor": "text", "default": "HYPE · Long"}, "sub": {"editor": "text", "default": "Size 0.15"},
           "value": {"editor": "text", "default": "-1.94 USD (-130.5%)"},
           "tone": {"editor": "enum", "options": ["default", "long", "short"], "default": "short"}},
    markup="""<div style="{{ card }}"><span style="{{ badgeStyle }}">{{ badge }}</span><span style="{{ col }}"><span style="{{ titleStyle }}">{{ title }}</span><span style="{{ subStyle }}">{{ sub }}</span></span><span style="{{ valueStyle }}">{{ value }}</span><dc-import name="MobileIcon" icon-name="chevron-forward" size="14" color="var(--text-3)" hint-size="14px,14px"></dc-import></div>""",
    body="""  renderVals() {
    // Bot 工具结果卡 · 资产行：持仓 / 行情，放在 bot 气泡外全宽排；点按进对应交易页由屏上 <a> 接
    const TONE = { default: 'var(--foreground)', long: 'var(--long)', short: 'var(--short)' };
    return {
      badge: this.props.badge ?? 'HY', title: this.props.title ?? 'HYPE · Long', sub: this.props.sub ?? 'Size 0.15', value: this.props.value ?? '-1.94 USD (-130.5%)',
      card: css({ display: 'flex', 'align-items': 'center', gap: '10px', padding: '12px 14px', 'border-radius': '16px', background: 'var(--card)', 'font-family': SANS }),
      badgeStyle: css({ width: '32px', height: '32px', 'flex-shrink': 0, 'border-radius': '999px', background: this.props.badgeColor ?? '#2bd4a3', color: '#ffffff', display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'font-size': '12px', 'font-weight': 700 }),
      col: css({ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column' }),
      titleStyle: css({ color: 'var(--foreground)', 'font-size': '14px', 'line-height': '18px', 'font-weight': 700 }),
      subStyle: css({ color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px' }),
      valueStyle: css({ color: TONE[this.props.tone ?? 'short'] ?? TONE.default, 'font-family': MONO, 'font-size': '14px', 'line-height': '18px', 'font-weight': 600, 'font-variant-numeric': 'tabular-nums', 'white-space': 'nowrap' }),
    };
  }""",
)

C["SearchField"] = dict(
    title="SearchField", w=360, h=44,
    props={"placeholder": {"editor": "text", "default": "Search markets"}, "value": {"editor": "text", "default": ""},
           "trailing": {"editor": "text", "default": ""}},
    markup="""<label style="{{ box }}"><dc-import name="MobileIcon" icon-name="search" size="17" color="var(--text-3)" hint-size="17px,17px"></dc-import><span style="{{ slot }}"><sc-if value="{{ empty }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ ph }}">{{ placeholder }}</span></sc-if><input type="text" enterKeyHint="search" value="{{ value }}" aria-label="{{ placeholder }}" onChange="{{ edit }}" style="{{ inputStyle }}"></span><sc-if value="{{ filled }}" hint-placeholder-val="{{ false }}"><button type="button" aria-label="Clear search" onClick="{{ clear }}" style="{{ clearStyle }}"><dc-import name="MobileIcon" icon-name="close" size="15" color="var(--text-3)" hint-size="15px,15px"></dc-import></button></sc-if><sc-if value="{{ hasTrailing }}" hint-placeholder-val="{{ false }}"><button type="button" style="{{ trailStyle }}"><span>{{ trailing }}</span><dc-import name="MobileIcon" icon-name="chevron-down" size="14" color="var(--text-3)" hint-size="14px,14px"></dc-import></button></sc-if></label>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/search-field/SearchField.tsx — 胶囊（iOS 26+ 搜索框，ADR-0203）；受控输入，有值出清除 ×；trailing = 框内最右附件（市场列表的 Strict ⌄，platform/market-picker/StrictMenu.tsx）
    const value = this.state.value ?? this.props.value ?? '';
    const trailing = this.props.trailing ?? '';
    const text = { 'font-family': SANS, 'font-size': '16px', 'line-height': '21px' };
    return {
      value, placeholder: this.props.placeholder ?? 'Search markets', filled: value !== '', empty: value === '', trailing, hasTrailing: !!trailing,
      edit: (e) => this.setState({ value: e.target.value }), clear: () => this.setState({ value: '' }),
      box: css({ height: 'var(--ios-search-field)', 'box-sizing': 'border-box', width: '100%', 'border-radius': capsule(IOS['search-field']) + 'px', background: 'var(--fill-2)', padding: '0 13px', display: 'flex', 'align-items': 'center', gap: '9px', 'font-family': SANS }),
      slot: css({ position: 'relative', flex: 1, 'min-width': 0, display: 'flex', 'align-items': 'center' }),
      ph: css(Object.assign({ position: 'absolute', left: 0, right: 0, color: 'var(--text-3)', 'pointer-events': 'none', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }, text)),
      inputStyle: css(Object.assign({ position: 'relative', width: '100%', border: 'none', outline: 'none', background: 'transparent', padding: 0, color: 'var(--foreground)', appearance: 'none' }, text)),
      clearStyle: css({ border: 'none', background: 'transparent', padding: '2px', display: 'flex' }),
      trailStyle: css({ border: 'none', 'border-left': '1px solid var(--hair)', background: 'transparent', padding: '0 0 0 10px', display: 'flex', 'align-items': 'center', gap: '3px', color: 'var(--muted-foreground)', 'font-family': SANS, 'font-size': '14px', 'font-weight': 600, 'white-space': 'nowrap' }),
    };
  }""",
)

C["DropButton"] = dict(
    title="DropButton", w=140, h=32,
    props={"label": {"editor": "text", "default": "All vaults"}, "grow": {"editor": "boolean", "default": False}},
    markup="""<button type="button" aria-label="{{ label }}" style="{{ style }}"><span style="{{ text }}">{{ label }}</span><dc-import name="MobileIcon" icon-name="chevron-down" size="14" color="var(--text-3)" hint-size="14px,14px"></dc-import></button>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/drop-button/DropButton.tsx — 32 高胶囊、fill-2 底、文案截断 + ⌄；点按开选项 sheet（ChoiceSheet）由调用方接
    return {
      label: this.props.label ?? 'All vaults',
      style: css({ height: '32px', 'box-sizing': 'border-box', 'min-width': 0, 'flex-shrink': this.props.grow ? 1 : 0, border: 'none', 'border-radius': capsule(32) + 'px', background: 'var(--fill-2)', padding: '0 10px 0 12px', display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-family': SANS }),
      text: css({ 'min-width': 0, overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', color: 'var(--foreground)', 'font-size': '14px', 'line-height': '18px', 'font-weight': 600 }),
    };
  }""",
)

SEG_BODY = """  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    const items = String(this.props.items ?? '%DEFAULT%').split(',').map((s) => s.trim()).filter(Boolean);
    const cur = this.state.sel ?? this.props.selected ?? items[0];
%EXTRA%
    return { %RETURN% };
  }"""

C["Segmented"] = dict(
    title="Segmented", w=300, h=32,
    props={"items": {"editor": "text", "default": "Cross,Isolated"}, "selected": {"editor": "text", "default": "Cross"}, "small": {"editor": "boolean", "default": False},
           "tone": {"editor": "enum", "options": ["default", "side"], "default": "default"},
           "onPick": {"editor": None, "tsType": "(label: string) => void"}},
    markup="""<div role="tablist" style="{{ track }}"><sc-for list="{{ segs }}" as="s" hint-placeholder-count="2"><button type="button" role="tab" onClick="{{ s.pick }}" style="{{ s.style }}">{{ s.label }}</button></sc-for></div>""",
    body=SEG_BODY.replace("%DEFAULT%", "Cross,Isolated").replace("%EXTRA%", """    // apps/mobile/src/ui/primitives/segmented/Segmented.tsx — iOS = 系统 Picker(.segmented)（SIGLA-1689）：
    // 轨高 32 胶囊、选中块 28 高胶囊（iOS 27 像素量取视觉，布局框 31 / 27；FINDINGS §8 / SIGLA-1725，ADR-0203 决策 5），段字为系统字体；
    // small 档在 iOS 上同高同字（系统 segmented 的 mini / small / regular 同高，26.5 / 27.0 实测），只 Android JS 件更矮；
    // App 不用 large 档（视觉 49 / 45），kit 不收
    const h = IOS['segmented-track'];
    // onPick（可选）：把选中项回传给所在屏，屏上内容随之切换
    // tone=side：Yes / No 这类带方向的二选一，首段选中填 --long-fill、次段选中填 --short-fill，字色 --on-fill（同 SideToggle）；default 为中性 --chip
    const side = (this.props.tone ?? 'default') === 'side';
    const segs = items.map((label, i) => { const on = label === cur; const dirFill = i === 0 ? 'var(--long-fill)' : 'var(--short-fill)'; return { label, pick: () => { this.setState({ sel: label }); if (this.props.onPick) this.props.onPick(label); }, style: css({ flex: 1, height: (h - 4) + 'px', border: 'none', 'border-radius': '999px', padding: '0 8px', background: on ? (side ? dirFill : 'var(--chip)') : 'transparent', 'box-shadow': on && !side ? 'var(--elevation-control)' : 'none', color: on && side ? 'var(--on-fill)' : 'var(--foreground)', 'font-family': 'system-ui, -apple-system, sans-serif', 'font-weight': on ? 600 : 500, 'font-size': '13px', 'line-height': '16px' }) }; });""").replace("%RETURN%", "segs, track: css({ display: 'flex', 'align-items': 'center', height: h + 'px', padding: '2px', 'border-radius': '999px', background: 'var(--fill-2)', width: '100%', 'box-sizing': 'border-box' })"),
)

C["LineTabs"] = dict(
    title="LineTabs", w=360, h=40,
    props={"items": {"editor": "text", "default": "Positions (3),Open Orders (3),Strategy (2)"}, "selected": {"editor": "text", "default": "Positions (3)"}, "size": {"editor": "enum", "options": ["sm", "md", "kit", "lg"], "default": "md"}, "gutter": {"editor": "boolean", "default": False}},
    markup="""<div role="tablist" style="{{ row }}"><sc-for list="{{ tabs }}" as="t" hint-placeholder-count="3"><button type="button" role="tab" onClick="{{ t.pick }}" style="{{ t.style }}">{{ t.label }}<sc-if value="{{ t.on }}" hint-placeholder-val="{{ false }}"><span style="{{ t.bar }}"></span></sc-if></button></sc-for></div>""",
    body=SEG_BODY.replace("%DEFAULT%", "Positions (3),Open Orders (3),Strategy (2)").replace("%EXTRA%", """    // apps/mobile/src/ui/primitives/line-tabs/LineTabs.tsx — 选中字与下划线用中性 --primary（选中态不用品牌青，ADR-0203 修订 2026-10-29）
    const SIZE = { sm: [12, 16, 800, 600, 17.5, 8.75, 'var(--text-3)'], md: [14, 18, 700, 500, 22, 11, 'var(--text-3)'], kit: [14, 18, 600, 600, 17.5, 8.75, 'var(--muted-foreground)'], lg: [16, 21, 800, 600, 21, 8.75, 'var(--text-3)'] };
    const size = this.props.size ?? 'md';
    const [fs, lh, wOn, wOff, gap, pb, idle] = SIZE[size] ?? SIZE.md;
    const tabs = items.map((label) => { const on = label === cur; return { label, on, pick: () => this.setState({ sel: label }), style: css({ position: 'relative', border: 'none', background: 'transparent', padding: '0 0 ' + pb + 'px', 'font-family': SANS, 'font-size': fs + 'px', 'line-height': lh + 'px', 'font-weight': on ? wOn : wOff, color: on ? 'var(--primary)' : idle, 'white-space': 'nowrap' }), bar: css({ position: 'absolute', left: 0, right: 0, bottom: '-1px', height: '2px', 'border-radius': size === 'kit' ? 0 : '999px', background: 'var(--primary)' }) }; });""").replace("%RETURN%", "tabs, row: css({ display: 'flex', gap: gap + 'px', 'border-bottom': '1px solid var(--hair)', padding: this.props.gutter ? '0 16px' : 0 })"),
)

C["PillTabs"] = dict(
    title="PillTabs", w=360, h=30,
    props={"items": {"editor": "text", "default": "All,Favorites,Gainers,Losers"}, "selected": {"editor": "text", "default": "All"}, "size": {"editor": "enum", "options": ["sm", "md"], "default": "sm"}, "fill": {"editor": "boolean", "default": False}, "mono": {"editor": "boolean", "default": False},
           "scrollable": {"editor": "boolean", "default": False}, "overflow": {"editor": "text", "default": ""}},
    markup="""<div role="tablist" style="{{ row }}"><sc-for list="{{ pills }}" as="p" hint-placeholder-count="4"><button type="button" role="tab" onClick="{{ p.pick }}" style="{{ p.style }}">{{ p.label }}</button></sc-for><sc-if value="{{ hasOverflow }}" hint-placeholder-val="{{ false }}"><button type="button" aria-label="{{ overflowLabel }}" style="{{ overflowStyle }}"><span>{{ overflowText }}</span><dc-import name="MobileIcon" icon-name="chevron-down" size="13" color="{{ overflowIcon }}" hint-size="13px,13px"></dc-import></button></sc-if></div>""",
    body=SEG_BODY.replace("%DEFAULT%", "All,Favorites,Gainers,Losers").replace("%EXTRA%", """    // apps/mobile/src/ui/primitives/pill-tabs/PillTabs.tsx
    // scrollable：档位放不下时横滚（与 fill 互斥）；overflow = 末尾「更多」档（点开二级选单，调用方自己开 sheet）：当前值落在二级选单里（selected 不在 items）时就地显示该档并带选中态
    const md = this.props.size === 'md';
    const scroll = !!this.props.scrollable && !this.props.fill;
    const overflow = this.props.overflow ?? '';
    const ovOn = !!overflow && !items.includes(cur);
    const pills = items.map((label) => { const on = label === cur; return { label, pick: () => this.setState({ sel: label }), style: css({ flex: this.props.fill ? 1 : undefined, 'flex-shrink': scroll ? 0 : undefined, border: 'none', 'border-radius': '999px', padding: md ? '5.25px 8.75px' : '5.25px 10.5px', background: on ? 'var(--fill-2)' : 'transparent', color: on ? 'var(--foreground)' : 'var(--text-3)', 'font-family': this.props.mono ? MONO : SANS, 'font-weight': on ? 700 : 500, 'font-size': md ? '14px' : '12px', 'line-height': md ? '18px' : '16px', 'white-space': 'nowrap' }) }; });""").replace("%RETURN%", "pills, hasOverflow: !!overflow, overflowText: ovOn ? cur : overflow, overflowLabel: overflow, overflowIcon: ovOn ? 'var(--foreground)' : 'var(--text-3)', overflowStyle: css({ display: 'flex', 'align-items': 'center', 'justify-content': 'center', gap: '1.75px', 'flex-shrink': 0, border: 'none', 'border-radius': '999px', padding: md ? '5.25px 8.75px' : '5.25px 10.5px', background: ovOn ? 'var(--fill-2)' : 'transparent', color: ovOn ? 'var(--foreground)' : 'var(--text-3)', 'font-family': this.props.mono ? MONO : SANS, 'font-weight': ovOn ? 700 : 500, 'font-size': md ? '14px' : '12px', 'line-height': md ? '18px' : '16px', 'white-space': 'nowrap' }), row: css({ display: 'flex', 'align-items': 'center', gap: '3.5px', 'overflow-x': scroll ? 'auto' : undefined, 'scrollbar-width': 'none' })"),
)

C["Toggle"] = dict(
    title="Toggle", w=63, h=28,
    props={"on": {"editor": "boolean", "default": True}, "label": {"editor": "text", "default": "Toggle"}, "disabled": {"editor": "boolean", "default": False}},
    markup="""<button type="button" role="switch" aria-checked="{{ on }}" aria-label="{{ label }}" onClick="{{ flip }}" style="{{ track }}"><span style="{{ thumb }}"></span></button>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/primitives/toggle/Toggle.tsx — iOS = 系统 Toggle（SIGLA-1689）：轨 63×28 胶囊、滑块 37×24 内缩 2（iOS 27 像素量取视觉，布局框 61；FINDINGS §8 / SIGLA-1725），滑块恒白；
    // 开态色用中性灰 --switch-track-on，不用 systemGreen（ADR-0203 决策 4），也不用前景色（暗色下白轨白滑块看不见）
    // 系统滑块无阴影（iOS 26.5 / 27.0 layer 实测 shadowOpacity 0，SIGLA-1723），白滑块靠 2pt 轨圈辨认
    const on = this.state.on ?? (this.props.on ?? true);
    const TRACK_W = IOS['toggle-width'], TRACK_H = IOS['toggle-height'], THUMB_W = IOS['toggle-thumb-width'], INSET = IOS['toggle-thumb-inset'], THUMB_H = TRACK_H - 2 * INSET;
    return {
      on, label: this.props.label ?? 'Toggle', flip: () => this.setState({ on: !on }),
      track: css({ position: 'relative', width: TRACK_W + 'px', height: TRACK_H + 'px', padding: 0, border: 'none', 'border-radius': '999px', background: on ? 'var(--switch-track-on)' : 'var(--switch-track-off)', opacity: this.props.disabled ? 0.5 : 1 }),
      thumb: css({ position: 'absolute', top: INSET + 'px', left: (on ? TRACK_W - THUMB_W - INSET : INSET) + 'px', width: THUMB_W + 'px', height: THUMB_H + 'px', 'border-radius': '999px', background: 'var(--switch-thumb-off)' }),
    };
  }""",
)

C["Checkbox"] = dict(
    title="Checkbox", w=160, h=18,
    props={"checked": {"editor": "boolean", "default": False}, "size": {"editor": "enum", "options": ["md", "sm"], "default": "md"}, "label": {"editor": "text", "default": "Reduce only"}},
    markup="""<button type="button" role="checkbox" aria-checked="{{ on }}" onClick="{{ flip }}" style="{{ row }}"><span style="{{ box }}"><sc-if value="{{ on }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="checkmark" size="{{ tick }}" weight="3" color="var(--primary-foreground)" hint-size="12px,12px"></dc-import></sc-if></span><span style="{{ text }}">{{ label }}</span></button>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/primitives/checkbox/Checkbox.tsx — 勾选填充中性 --primary、勾用 --primary-foreground（选中态不用品牌青，ADR-0203 修订 2026-10-29）
    const on = this.state.on ?? !!this.props.checked;
    const s = this.props.size === 'sm' ? 14 : 18;
    return {
      on, label: this.props.label ?? 'Reduce only', tick: s === 14 ? 10 : 12, flip: () => this.setState({ on: !on }),
      row: css({ display: 'inline-flex', 'align-items': 'center', gap: '8px', border: 'none', background: 'transparent', padding: 0 }),
      box: css({ width: s + 'px', height: s + 'px', 'box-sizing': 'border-box', 'border-radius': '4px', border: '1px solid ' + (on ? 'var(--primary)' : 'var(--text-3)'), background: on ? 'var(--primary)' : 'transparent', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      text: css({ 'font-family': SANS, 'font-size': '12px', 'line-height': '16px', color: 'var(--muted-foreground)', 'white-space': 'nowrap' }),
    };
  }""",
)

C["Tag"] = dict(
    title="Tag", w=60, h=18,
    props={"label": {"editor": "text", "default": "Perps"}, "tone": {"editor": "enum", "options": ["neutral", "up", "down", "accent", "warning"], "default": "neutral"}},
    markup="""<span style="{{ style }}">{{ label }}</span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/tag/Tag.tsx
    const TONE = { neutral: ['var(--fill-2)', 'var(--muted-foreground)'], up: ['var(--long-wash)', 'var(--long)'], down: ['var(--short-wash)', 'var(--short)'], accent: ['var(--primary-dim)', 'var(--primary)'], warning: ['color-mix(in oklch, var(--warning) 10%, transparent)', 'var(--warning)'] };
    const [bg, fg] = TONE[this.props.tone ?? 'neutral'] ?? TONE.neutral;
    return { label: this.props.label ?? 'Perps', style: css({ display: 'inline-block', padding: '1.75px 5.25px', 'border-radius': '4px', background: bg, color: fg, 'font-family': SANS, 'font-size': '11px', 'line-height': '14px', 'font-weight': 500, 'white-space': 'nowrap' }) };
  }""",
)

C["ProviderLogo"] = dict(
    title="ProviderLogo", w=52, h=52,
    props={"provider": {"editor": "enum", "options": ["anthropic", "openai", "openrouter", "deepseek", "kimi", "glm", "custom"], "default": "kimi"}, "size": {"editor": "int", "default": 36, "min": 16, "max": 64}},
    markup='<span role="img" aria-label="{{ label }}" style="{{ box }}"><sc-if value="{{ is_anthropic }}" hint-placeholder-val="{{ false }}"><svg viewBox="0 0 35 24" width="{{ mark }}" height="{{ mark }}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="var(--foreground)" style="display: block"><path fill-rule="evenodd" clip-rule="evenodd" d="M-0.00143743 24L9.56656 -1.90735e-06H15.0546L24.6226 24H19.2626L17.3106 18.96H7.29456L5.34256 24H-0.00143743ZM9.02256 14.496H15.5826L12.3026 6.064L9.02256 14.496ZM29.0386 24L19.4706 -1.90735e-06H24.7186L34.2866 24H29.0386Z"></path></svg></sc-if><sc-if value="{{ is_openai }}" hint-placeholder-val="{{ false }}"><svg viewBox="24 24 132 132" width="{{ mark }}" height="{{ mark }}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="var(--foreground)" style="display: block"><path fill-rule="evenodd" clip-rule="evenodd" d="M75.91 73.628V62.232c0-.96.36-1.68 1.199-2.16l22.912-13.194c3.119-1.8 6.838-2.639 10.676-2.639 14.394 0 23.511 11.157 23.511 23.032 0 .839 0 1.799-.12 2.758l-23.752-13.914c-1.439-.84-2.879-.84-4.318 0L75.91 73.627Zm53.499 44.383v-27.23c0-1.68-.72-2.88-2.159-3.719L97.142 69.55l9.836-5.638c.839-.48 1.559-.48 2.399 0l22.912 13.195c6.598 3.839 11.035 11.995 11.035 19.912 0 9.116-5.397 17.513-13.915 20.992v.001Zm-60.577-23.99-9.836-5.758c-.84-.48-1.2-1.2-1.2-2.16v-26.39c0-12.834 9.837-22.55 23.152-22.55 5.039 0 9.716 1.679 13.676 4.678L70.993 55.516c-1.44.84-2.16 2.039-2.16 3.719v34.787-.002Zm21.173 12.234L75.91 98.339V81.546l14.095-7.917 14.094 7.917v16.793l-14.094 7.916Zm9.056 36.467c-5.038 0-9.716-1.68-13.675-4.678l23.631-13.676c1.439-.839 2.159-2.038 2.159-3.718V85.863l9.956 5.757c.84.48 1.2 1.2 1.2 2.16v26.389c0 12.835-9.957 22.552-23.27 22.552v.001Zm-28.43-26.75L47.72 102.778c-6.599-3.84-11.036-11.996-11.036-19.913 0-9.236 5.518-17.513 14.034-20.992v27.35c0 1.68.72 2.879 2.16 3.718l29.989 17.393-9.837 5.638c-.84.48-1.56.48-2.399 0Zm-1.318 19.673c-13.555 0-23.512-10.196-23.512-22.792 0-.959.12-1.919.24-2.879l23.63 13.675c1.44.84 2.88.84 4.32 0l30.108-17.392v11.395c0 .96-.361 1.68-1.2 2.16l-22.912 13.194c-3.119 1.8-6.837 2.639-10.675 2.639Zm29.748 14.274c14.515 0 26.63-10.316 29.39-23.991 13.434-3.479 22.071-16.074 22.071-28.91 0-8.396-3.598-16.553-10.076-22.43.6-2.52.96-5.039.96-7.557 0-17.153-13.915-29.99-29.989-29.99-3.239 0-6.358.48-9.477 1.56-5.398-5.278-12.835-8.637-20.992-8.637-14.515 0-26.63 10.316-29.39 23.991-13.434 3.48-22.07 16.074-22.07 28.91 0 8.396 3.598 16.553 10.075 22.431-.6 2.519-.96 5.038-.96 7.556 0 17.154 13.915 29.989 29.99 29.989 3.238 0 6.357-.479 9.476-1.559 5.397 5.278 12.835 8.637 20.992 8.637Z"></path></svg></sc-if><sc-if value="{{ is_openrouter }}" hint-placeholder-val="{{ false }}"><svg viewBox="19.82 17.199 365.556 258.298" width="{{ mark }}" height="{{ mark }}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="var(--foreground)" style="display: block"><path fill-rule="evenodd" clip-rule="evenodd" d="M303.9475,17.19926c42.79734,0,77.48933,34.69327,77.48933,77.48933s-34.69199,77.48933-77.48933,77.48933l76.86166,76.86244c9.76367,9.76313,2.84903,26.45667-10.95697,26.45667h-220.88335c-71.32686,0-129.14889-57.82202-129.14889-129.14889S77.64197,17.19926,148.96884,17.19926h154.97866ZM148.96884,68.85881c-42.79607,0-77.48933,34.69327-77.48933,77.48933s34.69327,77.48933,77.48933,77.48933,77.48933-34.69327,77.48933-77.48933-34.69327-77.48933-77.48933-77.48933Z"></path></svg></sc-if><sc-if value="{{ is_deepseek }}" hint-placeholder-val="{{ false }}"><svg viewBox="0 0 63.1196 46.4033" width="{{ mark }}" height="{{ mark }}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="#4D6BFE" style="display: block"><path fill-rule="evenodd" clip-rule="evenodd" d="M62.4575 3.89441C61.7888 3.56726 61.501 4.1908 61.1101 4.50769C60.9763 4.60999 60.863 4.7428 60.75 4.86548C59.7727 5.9082 58.6311 6.59302 57.1394 6.51123C54.9587 6.38855 53.0969 7.07349 51.4512 8.73975C51.1013 6.68506 49.939 5.45837 48.1699 4.67126C47.2441 4.26233 46.3081 3.85352 45.6599 2.96411C45.2073 2.33032 45.084 1.625 44.8577 0.929932C44.7136 0.510864 44.5696 0.081543 44.0862 0.0098877C43.5615 -0.0718994 43.3557 0.367676 43.1501 0.735718C42.3271 2.2384 42.0083 3.89441 42.0391 5.5708C42.1111 9.34277 43.7056 12.3481 46.8738 14.4846C47.2336 14.73 47.3264 14.9753 47.2131 15.333C46.9971 16.0691 46.74 16.7847 46.5137 17.5206C46.3696 17.9908 46.1538 18.093 45.6497 17.8887C43.9114 17.1628 42.4094 16.0895 41.0825 14.7913C38.8298 12.6139 36.7932 10.2117 34.2524 8.33081C33.6558 7.89124 33.0593 7.48242 32.4421 7.09399C29.8499 4.57922 32.7815 2.5144 33.4604 2.26904C34.1702 2.01343 33.7073 1.1344 31.4133 1.14465C29.1196 1.15479 27.0212 1.92151 24.3467 2.94373C23.9558 3.09705 23.5444 3.20947 23.1226 3.30151C20.6951 2.84143 18.1748 2.73926 15.5415 3.03577C10.5835 3.58777 6.62329 5.92859 3.7124 9.92554C0.215088 14.73 -0.60791 20.1886 0.400146 25.8824C1.45972 31.8828 4.5249 36.8508 9.23608 40.7354C14.1221 44.7629 19.7488 46.7357 26.1675 46.3575C30.0659 46.1327 34.4067 45.6113 39.303 41.4713C40.5374 42.0847 41.8335 42.33 43.9834 42.514C45.6394 42.6674 47.2336 42.4323 48.468 42.1766C50.4019 41.7678 50.2683 39.9789 49.5688 39.6517C43.9009 37.0144 45.1455 38.0878 44.0142 37.2189C46.8943 33.8148 51.2351 30.278 52.9324 18.8188C53.0662 17.9091 52.9529 17.3367 52.9324 16.6006C52.9221 16.1509 53.0249 15.9771 53.5393 15.9259C54.9587 15.7625 56.3372 15.3739 57.6023 14.6788C61.2747 12.6753 62.7559 9.38367 63.1055 5.43799C63.157 4.83484 63.0952 4.2113 62.4575 3.89441ZM30.4568 39.4065C24.9639 35.0927 22.2998 33.6718 21.199 33.7332C20.1704 33.7944 20.3557 34.97 20.5818 35.7367C20.8186 36.493 21.1272 37.0144 21.5591 37.6788C21.8574 38.1184 22.0632 38.7727 21.2607 39.2633C19.4915 40.3571 16.416 38.8953 16.272 38.8237C12.6924 36.718 9.69897 33.9375 7.59033 30.1349C5.55347 26.4753 4.37061 22.5499 4.17529 18.3589C4.12378 17.3468 4.42212 16.989 5.43018 16.8051C6.75708 16.5597 8.12524 16.5087 9.45215 16.7029C15.0581 17.5206 19.8311 20.025 23.8323 23.9913C26.116 26.2504 27.844 28.9491 29.6235 31.5864C31.5164 34.3873 33.553 37.0553 36.145 39.2429C37.0605 40.0095 37.791 40.5922 38.4905 41.0215C36.3816 41.2567 32.8638 41.3077 30.4568 39.4065ZM33.0901 22.4886C33.0901 22.0388 33.4502 21.681 33.9026 21.681C34.0056 21.681 34.0981 21.7015 34.1804 21.7322C34.2935 21.7731 34.3965 21.8344 34.4788 21.9264C34.6228 22.0695 34.7051 22.2739 34.7051 22.4886C34.7051 22.9384 34.345 23.2961 33.8923 23.2961C33.4397 23.2961 33.0901 22.9384 33.0901 22.4886ZM41.2676 26.6798C40.7432 26.8944 40.2185 27.0784 39.7144 27.0989C38.9326 27.1398 38.0789 26.8229 37.616 26.4344C36.896 25.8313 36.3816 25.494 36.1658 24.441C36.073 23.9913 36.1245 23.2961 36.2068 22.8975C36.3921 22.0388 36.1863 21.4868 35.5793 20.986C35.0857 20.577 34.4583 20.4646 33.769 20.4646C33.5117 20.4646 33.2751 20.3522 33.1003 20.2601C32.8123 20.1171 32.5757 19.7593 32.802 19.3197C32.874 19.1766 33.2239 18.8291 33.3062 18.7677C34.2422 18.2362 35.3223 18.4099 36.3201 18.8086C37.2458 19.1869 37.9453 19.882 38.9534 20.8633C39.9819 22.0491 40.167 22.3762 40.7534 23.2655C41.2163 23.9607 41.6379 24.6761 41.926 25.494C42.1008 26.0051 41.8745 26.4242 41.2676 26.6798Z"></path></svg></sc-if><sc-if value="{{ is_kimi }}" hint-placeholder-val="{{ false }}"><img src="/_blob/9af2c2ddb5c60e3bcb73352b70355c2b" alt="" style="display: block; width: 100%; height: 100%; border-radius: inherit"></sc-if><sc-if value="{{ is_glm }}" hint-placeholder-val="{{ false }}"><svg viewBox="16 24 128 112" width="{{ mark }}" height="{{ mark }}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="var(--foreground)" style="display: block"><path fill-rule="evenodd" clip-rule="evenodd" d="M82.771 33.208L75.0661 44.157C74.4609 45.0175 73.6581 45.7202 72.7251 46.2063C71.7922 46.6924 70.7562 46.9476 69.7043 46.9506H27.7104V33.1629L82.771 33.208Z"></path><path fill-rule="evenodd" clip-rule="evenodd" d="M135.083 33.2075L68.9835 126.837H24.917L91.0167 33.2075H135.083Z"></path><path fill-rule="evenodd" clip-rule="evenodd" d="M77.2741 126.837L85.024 115.843C85.6316 114.988 86.4359 114.292 87.3692 113.814C88.3025 113.336 89.3372 113.089 90.3859 113.095H132.335V126.612L77.2741 126.837Z"></path></svg></sc-if><sc-if value="{{ is_custom }}" hint-placeholder-val="{{ false }}"><svg viewBox="0 0 24 24" width="{{ mark }}" height="{{ mark }}" aria-hidden="true" fill="none" stroke="var(--muted-foreground)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display: block"><rect width="20" height="8" x="2" y="2" rx="2"></rect><rect width="20" height="8" x="2" y="14" rx="2"></rect><path d="M6 6h.01"></path><path d="M6 18h.01"></path></svg></sc-if></span>',
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/provider-logo/ProviderLogo.tsx（SIGLA-1992；custom = 线性 server，同 Web 与代码，SIGLA-1997）。尺寸档 18 / 36 / 44 / 52。服务商 logo 是设计系统单色规则的例外（README「图标与标识」）：只作身份标识，恒放中性底块，不表达状态或操作
    const id = this.props.provider ?? 'kimi';
    const size = this.props.size ?? 36;
    return { box: css({ width: size + 'px', height: size + 'px', 'flex-shrink': 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center', overflow: 'hidden', 'border-radius': 'var(--rad-sm)', background: 'var(--fill-2)' }), label: id, mark: Math.round(size * 0.625), is_anthropic: id === 'anthropic', is_openai: id === 'openai', is_openrouter: id === 'openrouter', is_deepseek: id === 'deepseek', is_kimi: id === 'kimi', is_glm: id === 'glm', is_custom: id === 'custom' };
  }""",
)

C["Chip"] = dict(
    title="Chip", w=100, h=27,
    props={"label": {"editor": "text", "default": "All markets"}, "on": {"editor": "boolean", "default": False}, "dropdown": {"editor": "boolean", "default": True}, "fill": {"editor": "boolean", "default": False}, "disabled": {"editor": "boolean", "default": False},
           "variant": {"editor": "enum", "options": ["filter", "suggestion"], "default": "filter"}},
    markup="""<button type="button" onClick="{{ flip }}" disabled="{{ disabled }}" style="{{ style }}"><span>{{ label }}</span><sc-if value="{{ dropdown }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileIcon" icon-name="chevron-down" size="12" color="{{ iconColor }}" hint-size="12px,12px"></dc-import></sc-if></button>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/primitives/chip/Chip.tsx — variant=suggestion（SIGLA-1681）：聊天起手提示，card 底整圆大胶囊 + 14/18 正文档，点按即发送一句（无 on 态）
    const on = this.state.on ?? !!this.props.on;
    const sug = this.props.variant === 'suggestion';
    return {
      label: this.props.label ?? 'All markets', dropdown: (this.props.dropdown ?? true) && !sug, iconColor: on ? 'var(--foreground)' : 'var(--text-3)', flip: () => this.setState({ on: !on }), disabled: !!this.props.disabled,
      style: css({ display: this.props.fill ? 'flex' : 'inline-flex', width: this.props.fill ? '100%' : undefined, 'justify-content': this.props.fill ? 'center' : undefined, 'box-sizing': 'border-box', opacity: this.props.disabled ? 0.4 : undefined, 'align-items': 'center', gap: '3.5px', padding: sug ? '10px 14px' : '5.25px 10.5px', border: 'none', 'border-radius': '999px', background: sug ? 'var(--card)' : on ? 'var(--fill)' : 'var(--fill-2)', color: sug || on ? 'var(--foreground)' : 'var(--muted-foreground)', 'font-family': SANS, 'font-size': sug ? '14px' : '12px', 'line-height': sug ? '18px' : '16px', 'font-weight': sug ? 500 : 600, 'white-space': 'nowrap' }),
    };
  }""",
)

C["Row"] = dict(
    title="Row", w=360, h=36,
    props={"label": {"editor": "text", "default": "Liq. Price"}, "value": {"editor": "text", "default": "97,828.8"}, "sub": {"editor": "text", "default": ""},
           "tone": {"editor": "enum", "options": ["default", "long", "short", "warning", "info", "neutral"], "default": "default"},
           "size": {"editor": "enum", "options": ["xs", "sm", "md", "lg"], "default": "md"}, "mono": {"editor": "boolean", "default": True},
           "divider": {"editor": "boolean", "default": False}, "chevron": {"editor": "boolean", "default": False}, "info": {"editor": "boolean", "default": False}},
    markup="""<div style="{{ row }}"><span style="{{ labelStyle }}">{{ label }}<sc-if value="{{ info }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="information-circle-outline" size="12" color="var(--muted-foreground)" hint-size="12px,12px"></dc-import></sc-if></span><span style="{{ right }}"><span style="{{ valueStyle }}">{{ value }}</span><sc-if value="{{ hasSub }}" hint-placeholder-val="{{ false }}"><span style="{{ subStyle }}">{{ sub }}</span></sc-if><sc-if value="{{ chevron }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="chevron-forward" size="16" color="var(--text-3)" hint-size="16px,16px"></dc-import></sc-if></span></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/row/Row.tsx + foundation/toneClass.ts
    const TONE = { default: 'var(--foreground)', long: 'var(--long)', short: 'var(--short)', warning: 'var(--warning)', info: 'var(--info)', neutral: 'var(--text-3)' };
    const SIZE = { xs: [12, 16, 0], sm: [14, 18, 5], md: [14, 18, 9], lg: [14, 18, 12.25] };
    const [fs, lh, py] = SIZE[this.props.size ?? 'md'] ?? SIZE.md;
    const sub = this.props.sub ?? '';
    return {
      label: this.props.label ?? 'Liq. Price', value: this.props.value ?? '97,828.8', sub, hasSub: !!sub, chevron: !!this.props.chevron, info: !!this.props.info,
      row: css({ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '10.5px', padding: py + 'px 0', 'border-top': this.props.divider ? '1px solid var(--hair)' : undefined, 'font-family': SANS, 'font-size': fs + 'px', 'line-height': lh + 'px' }),
      labelStyle: css({ color: 'var(--muted-foreground)', 'font-weight': 500, display: 'inline-flex', 'align-items': 'center', gap: '1.75px', 'text-decoration': this.props.info ? 'underline' : 'none', 'text-underline-offset': '3px' }),
      right: css({ display: 'flex', 'align-items': 'center', gap: '5.25px', 'text-align': 'right' }),
      valueStyle: css({ color: TONE[this.props.tone ?? 'default'], 'font-family': this.props.mono === false ? SANS : MONO, 'font-weight': 600, 'font-variant-numeric': 'tabular-nums' }),
      subStyle: css({ color: 'var(--text-3)', 'font-weight': 400 }),
    };
  }""",
)

C["SettingsRow"] = dict(
    title="SettingsRow", w=360, h=61,
    props={"label": {"editor": "text", "default": "Order confirmation"}, "sub": {"editor": "text", "default": "Review the order before it is submitted"},
           "value": {"editor": "text", "default": ""}, "control": {"editor": "enum", "options": ["chevron", "menu", "toggle", "toggle-off", "none"], "default": "chevron"},
           "last": {"editor": "boolean", "default": False}, "dot": {"editor": "boolean", "default": False}, "trailingDot": {"editor": "boolean", "default": False},
           "destructive": {"editor": "boolean", "default": False}},
    markup="""<div style="{{ row }}"><div style="{{ main }}"><span style="{{ col }}"><span style="{{ labelStyle }}">{{ label }}<sc-if value="{{ dot }}" hint-placeholder-val="{{ false }}"><span style="{{ dotStyle }}"></span></sc-if></span><sc-if value="{{ hasSub }}" hint-placeholder-val="{{ true }}"><span style="{{ subStyle }}">{{ sub }}</span></sc-if></span><span style="{{ right }}"><sc-if value="{{ trailingDot }}" hint-placeholder-val="{{ false }}"><span style="{{ dotStyle }}"></span></sc-if><sc-if value="{{ hasValue }}" hint-placeholder-val="{{ false }}"><span style="{{ valueStyle }}">{{ value }}</span></sc-if><sc-if value="{{ isChevron }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileIcon" icon-name="chevron-forward" size="17" color="var(--text-3)" hint-size="17px,17px"></dc-import></sc-if><sc-if value="{{ isMenu }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="chevron-expand" size="14" color="var(--text-3)" hint-size="14px,14px"></dc-import></sc-if><sc-if value="{{ isToggle }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileToggle" on="{{ toggleOn }}" label="{{ label }}" hint-size="63px,28px"></dc-import></sc-if></span></div></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/settings-row/SettingsRow.tsx
    // control=menu：值 + 上下箭头，点按弹系统 pull-down 菜单（iOS UIMenu）；destructive：红字破坏性操作行，点按先弹确认
    const control = this.props.control ?? 'chevron';
    const sub = this.props.sub ?? '';
    const value = this.props.value ?? '';
    return {
      label: this.props.label ?? 'Order confirmation', sub, hasSub: !!sub, value, hasValue: !!value, isChevron: control === 'chevron', isMenu: control === 'menu', isToggle: control === 'toggle' || control === 'toggle-off', toggleOn: control === 'toggle',
      // inset grouped 行（ADR-0203 决策 5 / SIGLA-1728，iOS 26+ 系统设置实测）：单行行高 52（14/18 + 上下 12，min-height 补到 52），带副标题自然撑高（≈60）；
      // 分隔线从文字起点（左 16）起、贯穿到卡片右缘，不碰卡片左缘——外层只给左缩进，描边挂在内层主体上；末行收掉
      row: css({ 'box-sizing': 'border-box', 'padding-left': '16px', 'font-family': SANS }),
      main: css({ 'box-sizing': 'border-box', display: 'flex', 'align-items': 'center', gap: '10.5px', 'min-height': '52px', padding: '12px 16px 12px 0', 'border-bottom': this.props.last ? undefined : '1px solid var(--hair)' }),
      col: css({ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', gap: '1.75px' }),
      labelStyle: css({ color: this.props.destructive ? 'var(--short)' : 'var(--foreground)', 'font-size': '14px', 'line-height': '18px', 'font-weight': 600, display: 'flex', 'align-items': 'center', gap: '6px' }),
      dot: !!this.props.dot, trailingDot: !!this.props.trailingDot, dotStyle: css({ width: '6px', height: '6px', 'border-radius': '999px', background: 'var(--warning)' }),
      subStyle: css({ color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px' }),
      right: css({ display: 'flex', 'align-items': 'center', gap: '5.25px' }),
      valueStyle: css({ color: control === 'menu' ? 'var(--muted-foreground)' : 'var(--text-3)', 'font-size': '14px', 'line-height': '18px' }),
    };
  }""",
)

C["Header"] = dict(
    title="Header", w=402, h=108,
    props={"title": {"editor": "text", "default": "Preferences"}, "back": {"editor": "boolean", "default": True},
           "large": {"editor": "boolean", "default": False},
           "leftIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "leftGlass": {"editor": "boolean", "default": True},
           "rightIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "rightIcon2": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "rightLabel": {"editor": "text", "default": ""}},
    markup="""<header style="{{ wrap }}"><div style="{{ bar }}"><span style="{{ side }}"><sc-if value="{{ back }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileBackButton" hint-size="44px,44px"></dc-import></sc-if><sc-if value="{{ hasLeft }}" hint-placeholder-val="{{ false }}"><span style="{{ item }}"><dc-import name="MobileIcon" icon-name="{{ leftIcon }}" size="24" color="var(--foreground)" hint-size="24px,24px"></dc-import></span></sc-if></span><sc-if value="{{ inline }}" hint-placeholder-val="{{ true }}"><h1 style="{{ titleStyle }}">{{ title }}</h1></sc-if><span style="{{ sideRight }}"><sc-if value="{{ hasRight }}" hint-placeholder-val="{{ false }}"><span style="{{ group }}"><span style="{{ groupItem }}"><dc-import name="MobileIcon" icon-name="{{ rightIcon }}" size="24" color="var(--foreground)" hint-size="24px,24px"></dc-import></span><sc-if value="{{ hasRight2 }}" hint-placeholder-val="{{ false }}"><span style="{{ groupItem }}"><dc-import name="MobileIcon" icon-name="{{ rightIcon2 }}" size="24" color="var(--foreground)" hint-size="24px,24px"></dc-import></span></sc-if></span></sc-if><sc-if value="{{ hasRightLabel }}" hint-placeholder-val="{{ false }}"><span style="{{ textItem }}">{{ rightLabel }}</span></sc-if></span></div><sc-if value="{{ large }}" hint-placeholder-val="{{ false }}"><h1 style="{{ largeStyle }}">{{ title }}</h1></sc-if></header>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/header/Header.tsx = 原生导航栏（native-stack header，SIGLA-1696 / 1698）。栏高取 FINDINGS §7.1、栏按钮取 §8.1 像素量：
    // 顶部 54px 为安全区（不画状态栏）；栏 = 一整条 54 高满宽玻璃底板，无分隔线（分层交 scroll edge effect）；栏按钮取视觉玻璃圆 44×44、距边 16
    // （§8.1 像素量；宿主布局框 36、距边 20 只是布局框，玻璃向外扩 4，SIGLA-1724）；同侧两个按钮共用一只胶囊，视觉 102×44（系统 shared background）；large = 原生大标题，栏总高 106（inline 54 + 大标题行 52），滚动后折叠回 inline。
    // 标题字体留 Sigla（ADR-0203 决策 1）：inline 18/700（titleLg）、大标题 30/800（display）。返回只有字形（chevron.backward），不带文字。
    """ + GLASS_JS + """
    const back = this.props.back ?? true;
    const large = !!this.props.large;
    const left = this.props.leftIcon ?? '';
    // leftGlass=false：左槽件自带圆形外观（Account 头像），不再套系统玻璃底（Header.tsx hidesSharedBackground）
    const leftGlass = this.props.leftGlass ?? true;
    const right = this.props.rightIcon ?? '';
    const right2 = this.props.rightIcon2 ?? '';
    // 文字栏按钮（Edit / Done 一类，UIBarButtonItem title）：iOS 26+ 同样是 44 高玻璃胶囊，给了它就不画右侧图标
    const rightLabel = this.props.rightLabel ?? '';
    // 栏按钮视觉 44（单键）；双按钮合组每格 51 ⇒ 胶囊 102；按钮在 54 高栏内竖直居中
    const BAR = IOS['bar-height'], BTN = IOS['bar-button'], PAIR_ITEM = 51, EDGE = IOS['bar-edge'];
    const sideBase = { position: 'absolute', top: (BAR - BTN) / 2 + 'px', display: 'flex', 'align-items': 'center', gap: '8px' };
    // 标题两侧让开较宽一侧的按钮（合组 / 单键）+ 8 间距，保持居中
    const rightW = rightLabel ? rightLabel.length * 9 + 32 : right ? (right2 ? 2 * PAIR_ITEM : BTN) : 0;
    const sideW = Math.max(back || left ? BTN : 0, rightW);
    const titleInset = EDGE + sideW + 8 + 'px';
    return {
      title: this.props.title ?? 'Preferences', back: back && !left, large, inline: !large,
      leftIcon: left, hasLeft: !!left, rightIcon: right, hasRight: !!right && !rightLabel, rightIcon2: right2, hasRight2: !!right && !!right2 && !rightLabel,
      rightLabel, hasRightLabel: !!rightLabel,
      wrap: css(Object.assign({ position: 'relative', 'padding-top': 'var(--ios-bar-height)', 'font-family': SANS }, GLASS, { background: 'color-mix(in oklch, var(--background) 72%, transparent)', 'box-shadow': 'none' })),
      bar: css({ position: 'relative', height: 'var(--ios-bar-height)' }),
      side: css(Object.assign({ left: EDGE + 'px' }, sideBase)),
      sideRight: css(Object.assign({ right: EDGE + 'px' }, sideBase)),
      item: css(Object.assign({ width: BTN + 'px', height: BTN + 'px', 'border-radius': capsule(BTN) + 'px', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }, leftGlass ? GLASS : {})),
      group: css(Object.assign({ height: BTN + 'px', 'border-radius': capsule(BTN) + 'px', display: 'flex', 'align-items': 'center' }, GLASS)),
      groupItem: css({ width: (right2 ? PAIR_ITEM : BTN) + 'px', height: BTN + 'px', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      textItem: css(Object.assign({ height: BTN + 'px', padding: '0 16px', 'border-radius': capsule(BTN) + 'px', display: 'flex', 'align-items': 'center', color: 'var(--info)', 'font-size': '16px', 'line-height': '21px', 'font-weight': 600, 'white-space': 'nowrap' }, GLASS)),
      titleStyle: css({ position: 'absolute', left: titleInset, right: titleInset, top: 0, height: 'var(--ios-bar-height)', margin: 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center', color: 'var(--foreground)', 'font-size': '18px', 'line-height': '23px', 'font-weight': 700, 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }),
      largeStyle: css({ margin: 0, height: (IOS['bar-height-large'] - IOS['bar-height']) + 'px', 'box-sizing': 'border-box', padding: '4px 20px 12px', color: 'var(--foreground)', 'font-size': '30px', 'line-height': '36px', 'font-weight': 800, 'letter-spacing': '-0.02em', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }),
    };
  }""",
)

C["SheetHeader"] = dict(
    title="SheetHeader", w=402, h=52,
    props={"title": {"editor": "text", "default": "Close position"}, "back": {"editor": "boolean", "default": False}, "close": {"editor": "boolean", "default": True},
           "cancel": {"editor": "text", "default": ""}, "done": {"editor": "text", "default": ""}, "doneDisabled": {"editor": "boolean", "default": False},
           "right": {"editor": "text", "default": ""}},
    markup="""<sc-if value="{{ actions }}" hint-placeholder-val="{{ false }}"><div style="{{ bar }}"><span style="{{ slot }}"><sc-if value="{{ hasCancel }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileGlassIconButton" icon="close" label="{{ cancel }}" hint-size="44px,44px"></dc-import></sc-if></span><span style="{{ centerTitle }}">{{ title }}</span><span style="{{ slot }}"><dc-import name="MobileGlassIconButton" icon="checkmark" variant="prominent" disabled="{{ doneDisabled }}" label="{{ done }}" hint-size="44px,44px"></dc-import></span></div></sc-if><sc-if value="{{ plain }}" hint-placeholder-val="{{ true }}"><div style="{{ row }}"><sc-if value="{{ back }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileBackButton" hint-size="44px,44px"></dc-import></sc-if><span style="{{ titleStyle }}">{{ title }}</span><sc-if value="{{ hasRight }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileButton" variant="ghost" size="regular" label="{{ right }}" hint-size="48px,34.33px"></dc-import></sc-if><sc-if value="{{ showClose }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileIconButton" icon="close" size="36" tone="muted" label="Close" hint-size="36px,36px"></dc-import></sc-if></div></sc-if>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/sheet-header/SheetHeader.tsx
    // 给了 done（可再给 cancel）= 表单 sheet 的 iOS 导航栏形态，按 HIG 用标准字形（SIGLA-1696）：左取消 = xmark 玻璃圆、标题居中、
    // 右确认 = checkmark prominent（中性 primary 填充）；cancel / done 文本只作读屏名；doneDisabled 时确认置灰（必填未满）。
    // 两侧固定 44 宽槽，玻璃圆视觉 44 填满槽（iOS 27 像素量，SIGLA-1724），标题不随单侧缺席偏移；
    // 栏上内边距 2：抓手区 14 + 2 ⇒ 按钮上缘距 sheet 顶 16（系统 sheet 栏按钮实测）。iOS < 26 / Android App 退回文字形态（左 Cancel、右粗体 Done）
    // right = 代码 right 槽（canvas 只画文字动作，如 ChoiceSheet 的 Reset），给了就不画 close
    const done = this.props.done ?? '';
    const cancel = this.props.cancel ?? '';
    return {
      actions: !!done, plain: !done, cancel, hasCancel: !!cancel, done, doneDisabled: !!this.props.doneDisabled,
      bar: css({ display: 'flex', 'align-items': 'center', gap: '8px', padding: '2px 16px 4px', 'font-family': SANS }),
      slot: css({ width: 'var(--ios-bar-button)', height: 'var(--ios-bar-button)', 'flex-shrink': 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      centerTitle: css({ flex: 1, 'min-width': 0, 'text-align': 'center', color: 'var(--foreground)', 'font-size': '16px', 'line-height': '21px', 'font-weight': 700, 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }),
      title: this.props.title ?? 'Close position', back: !!this.props.back, right: this.props.right ?? '', hasRight: !!this.props.right, showClose: (this.props.close ?? true) && !this.props.right,
      row: css({ display: 'flex', 'align-items': 'center', gap: '10.5px', padding: '10.5px 17.5px 5.25px', 'font-family': SANS }),
      titleStyle: css({ flex: 1, 'min-width': 0, color: 'var(--foreground)', 'font-size': '16px', 'line-height': '21px', 'font-weight': 700 }),
    };
  }""",
)

C["SideToggle"] = dict(
    title="SideToggle", w=200, h=40,
    props={"side": {"editor": "enum", "options": ["buy", "sell"], "default": "buy"}, "buyLabel": {"editor": "text", "default": "Long"}, "sellLabel": {"editor": "text", "default": "Short"}, "disabled": {"editor": "boolean", "default": False}},
    markup="""<div role="radiogroup" aria-label="Side" style="{{ track }}"><button type="button" role="radio" aria-checked="{{ isBuy }}" disabled="{{ disabled }}" onClick="{{ pickBuy }}" style="{{ buyStyle }}">{{ buyLabel }}</button><button type="button" role="radio" aria-checked="{{ isSell }}" disabled="{{ disabled }}" onClick="{{ pickSell }}" style="{{ sellStyle }}">{{ sellLabel }}</button></div>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/trading/side-toggle/SideToggle.tsx — disabled = 提交在途锁住方向（只拦点按与读屏，视觉不变）
    const side = this.state.side ?? this.props.side ?? 'buy';
    const opt = (on, fill) => css({ flex: 1, border: 'none', 'border-radius': capsule(40) + 'px', padding: '0 5.25px', background: on ? fill : 'transparent', color: on ? 'var(--on-fill)' : 'var(--text-3)', 'font-family': SANS, 'font-size': '14px', 'font-weight': 700 });
    return {
      buyLabel: this.props.buyLabel ?? 'Long', sellLabel: this.props.sellLabel ?? 'Short', isBuy: side === 'buy', isSell: side === 'sell',
      disabled: !!this.props.disabled, pickBuy: () => this.setState({ side: 'buy' }), pickSell: () => this.setState({ side: 'sell' }),
      track: css({ display: 'flex', height: '40px', 'border-radius': capsule(40) + 'px', background: 'var(--card)', overflow: 'hidden', width: '100%' }),
      buyStyle: opt(side === 'buy', 'var(--long-fill)'), sellStyle: opt(side === 'sell', 'var(--short-fill)'),
    };
  }""",
)

C["PercentSlider"] = dict(
    title="PercentSlider", w=240, h=47,
    props={"value": {"editor": "range", "default": 0, "min": 0, "max": 100, "step": 1}, "tone": {"editor": "enum", "options": ["neutral", "long", "short"], "default": "neutral"}},
    markup="""<div role="slider" aria-label="Size percent" aria-valuenow="{{ value }}" style="{{ wrap }}"><div style="{{ track }}"></div><div style="{{ fill }}"></div><span style="{{ handle }}"></span><sc-for list="{{ notches }}" as="n" hint-placeholder-count="5"><span style="{{ n.style }}"></span></sc-for></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/percent-slider/PercentSlider.tsx — iOS = 系统 Slider（SIGLA-1689）：轨道 6 / r3、滑块 37×24 胶囊（iOS 27 实测）；
    // 滑块同系统：两色恒白、阴影 --elevation-slider-thumb（iOS 模拟器实测，SIGLA-1723 / FINDINGS §9）。
    // 0/25/50/75/100 档位点画在轨道下方（@expo/ui 57 无 ticks），两端各缩进半个滑块与滑块中心对齐
    const v = Math.max(0, Math.min(100, this.props.value ?? 0));
    const color = { neutral: 'var(--foreground)', long: 'var(--long)', short: 'var(--short)' }[this.props.tone ?? 'neutral'];
    const at = (p) => 'calc(' + IOS['slider-thumb-width'] / 2 + 'px + (100% - ' + IOS['slider-thumb-width'] + 'px) * ' + p / 100 + ')';
    return {
      value: v,
      wrap: css({ position: 'relative', height: '47px', width: '100%' }),
      track: css({ position: 'absolute', left: '0', right: '0', top: '18.5px', height: 'var(--ios-slider-track)', 'border-radius': IOS['slider-track'] / 2 + 'px', background: 'var(--fill)' }),
      fill: css({ position: 'absolute', left: '0', width: at(v), top: '18.5px', height: 'var(--ios-slider-track)', 'border-radius': IOS['slider-track'] / 2 + 'px', background: color }),
      handle: css({ position: 'absolute', top: '9.5px', left: 'calc(' + at(v) + ' - ' + IOS['slider-thumb-width'] / 2 + 'px)', width: 'var(--ios-slider-thumb-width)', height: 'var(--ios-slider-thumb-height)', 'border-radius': '999px', background: 'var(--switch-thumb-off)', 'box-shadow': 'var(--elevation-slider-thumb)' }),
      notches: [0, 25, 50, 75, 100].map((p) => ({ style: css({ position: 'absolute', top: '37px', left: 'calc(' + at(p) + ' - 2px)', width: '4px', height: '4px', 'border-radius': '999px', background: p <= v ? color : 'var(--border)' }) })),
    };
  }""",
)

C["ChangeBadge"] = dict(
    title="ChangeBadge", w=80, h=23,
    props={"value": {"editor": "text", "default": "+2.41%"}, "tone": {"editor": "enum", "options": ["long", "short", "neutral"], "default": "long"}},
    markup="""<span style="{{ style }}">{{ value }}</span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/trading/change-badge/ChangeBadge.tsx
    const TONE = { long: ['var(--long-wash)', 'var(--long)'], short: ['var(--short-wash)', 'var(--short)'], neutral: ['var(--fill-2)', 'var(--muted-foreground)'] };
    const [bg, fg] = TONE[this.props.tone ?? 'long'] ?? TONE.long;
    return { value: this.props.value ?? '+2.41%', style: css({ display: 'inline-block', 'min-width': '74px', 'box-sizing': 'border-box', padding: '3.5px 7px', 'border-radius': '6px', background: bg, color: fg, 'font-family': MONO, 'font-size': '12px', 'line-height': '16px', 'font-weight': 700, 'text-align': 'right' }) };
  }""",
)

C["Callout"] = dict(
    title="Callout", w=360, h=60,
    props={"tone": {"editor": "enum", "options": ["short", "warning", "info", "neutral"], "default": "warning"}, "title": {"editor": "text", "default": "Backup out of date"},
           "body": {"editor": "text", "default": "1 account is not in your iCloud backup."}, "size": {"editor": "enum", "options": ["sm", "md"], "default": "sm"}, "dismiss": {"editor": "boolean", "default": False},
           "footer": {"editor": "text", "default": ""}, "action": {"editor": "text", "default": ""}, "align": {"editor": "enum", "options": ["start", "center"], "default": "start"}, "alert": {"editor": "boolean", "default": False}},
    markup="""<div role="{{ role }}" style="{{ box }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="16" color="{{ iconColor }}" hint-size="16px,16px"></dc-import><span style="{{ col }}"><sc-if value="{{ hasTitle }}" hint-placeholder-val="{{ true }}"><span style="font-weight: 700">{{ title }}</span></sc-if><span>{{ body }}</span><sc-if value="{{ hasFooterRow }}" hint-placeholder-val="{{ false }}"><span style="{{ footerStyle }}"><span style="flex: 1; min-width: 0">{{ footer }}</span><sc-if value="{{ hasAction }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileButton" variant="surface" size="small" label="{{ action }}" hint-size="80px,28px"></dc-import></sc-if></span></sc-if></span><sc-if value="{{ dismiss }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIconButton" icon="close" size="28" tone="muted" label="Dismiss" hint-size="28px,28px"></dc-import></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/callout/Callout.tsx
    const TONE = { short: ['var(--short-wash)', 'var(--short)', 'alert-circle-outline', 'var(--short)'], warning: ['color-mix(in oklch, var(--warning) 10%, transparent)', 'var(--warning)', 'warning-outline', 'var(--warning)'], info: ['color-mix(in oklch, var(--info) 10%, transparent)', 'var(--info)', 'information-circle-outline', 'var(--info)'], neutral: ['var(--fill-2)', 'var(--muted-foreground)', 'information-circle-outline', 'var(--text-3)'] };
    const [bg, fg, icon, iconColor] = TONE[this.props.tone ?? 'warning'] ?? TONE.warning;
    const md = this.props.size === 'md';
    const title = this.props.title ?? 'Backup out of date';
    // footer = 正文下方的非文字内容（App 传 ReactNode，mt 3.5）：稿以一行文字示意，action = footer 里右侧的小号 surface 按钮（如防突袭横幅的 Turn off）；
    // align=center 文字居中；alert = 出现即播报（读屏角色 alert，视觉不变）
    const footer = this.props.footer ?? '';
    const action = this.props.action ?? '';
    return {
      role: this.props.alert ? 'alert' : 'note', footer, action, hasAction: !!action, hasFooterRow: !!footer || !!action,
      footerStyle: css({ 'margin-top': '3.5px', display: 'flex', 'align-items': 'center', gap: '8px' }),
      title, hasTitle: !!title, body: this.props.body ?? '1 account is not in your iCloud backup.', icon, iconColor, dismiss: !!this.props.dismiss,
      box: css({ display: 'flex', 'align-items': 'flex-start', gap: '7px', padding: '8.75px ' + (this.props.dismiss ? '3.5px' : '10.5px') + ' 8.75px 10.5px', 'border-radius': '14px', background: bg, color: fg, 'text-align': this.props.align === 'center' ? 'center' : 'left', 'font-family': SANS, 'font-size': md ? '14px' : '12px', 'line-height': md ? '18px' : '16px' }),
      col: css({ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', gap: '3.5px' }),
    };
  }""",
)

C["EmptyState"] = dict(
    title="EmptyState", w=360, h=227,
    props={"text": {"editor": "text", "default": "No open positions"}, "icon": {"editor": "enum", "options": list(ICONS), "default": "file-tray-outline"},
           "title": {"editor": "text", "default": ""}, "action": {"editor": "text", "default": ""}},
    markup="""<div style="{{ wrap }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="52" weight="1.4" color="var(--muted-foreground)" hint-size="52px,52px"></dc-import><sc-if value="{{ hasTitle }}" hint-placeholder-val="{{ false }}"><span style="{{ titleStyle }}">{{ title }}</span></sc-if><span style="{{ textStyle }}">{{ text }}</span><sc-if value="{{ hasAction }}" hint-placeholder-val="{{ false }}"><span style="margin-top: 16px; display: flex"><dc-import name="MobileButton" variant="accent" size="regular" label="{{ action }}" hint-size="140px,34.33px"></dc-import></span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/empty-state/EmptyState.tsx — iOS 17+ = 系统 ContentUnavailableView（SIGLA-1689）：
    // 符号 + 粗体标题 + 次级说明，系统字体与排版；操作按钮系统视图无槽位，仍是 RN 胶囊按钮接在下方（mt 16）。
    // 排版取 iOS 27 实测（FINDINGS §8.4，SIGLA-1727）：标题 title3 bold、说明 title3 次级色，均 20/24；符号与说明同色，ink 高 33.33；
    // 间距 = 实测 ink 距减图标框内留白 9.32（标题 14 · 说明 3.33，无标题时空串仍占位 31），上下内边距 = RN py-8 + Host 自身 10.33 / 45.67
    // 版式近似，判官是模拟器（ADR-0203 决策 11）；Android / iOS 16 走 IconHero 方块版
    const title = this.props.title ?? '';
    const action = this.props.action ?? '';
    const font = { 'font-size': '20px', 'line-height': '24px', 'text-align': 'center' };
    return {
      title, hasTitle: !!title, action, hasAction: !!action,
      titleStyle: css({ ...font, 'margin-top': '14px', color: 'var(--foreground)', 'font-weight': 700 }),
      text: this.props.text ?? 'No open positions', icon: this.props.icon ?? 'file-tray-outline',
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', padding: '42.33px 20px 32px', 'font-family': 'system-ui, -apple-system, sans-serif' }),
      textStyle: css({ ...font, 'margin-top': title ? '3.33px' : '31px', 'margin-bottom': '45.67px', color: 'var(--muted-foreground)' }),
    };
  }""",
)

C["IconHero"] = dict(
    title="IconHero", w=360, h=150,
    props={"icon": {"editor": "enum", "options": list(ICONS), "default": "checkmark-circle-outline"}, "tone": {"editor": "enum", "options": ["long", "short", "info", "neutral"], "default": "long"},
           "size": {"editor": "enum", "options": ["sm", "md", "lg"], "default": "md"}, "align": {"editor": "enum", "options": ["center", "start"], "default": "center"},
           "title": {"editor": "text", "default": "Allowed"}, "body": {"editor": "text", "default": "Allowed on iPhone 17 Pro."}},
    markup="""<div style="{{ wrap }}"><span aria-hidden="true" style="{{ tile }}"><dc-import name="MobileIcon" icon-name="{{ icon }}" size="{{ iconSize }}" color="{{ iconColor }}" hint-size="26px,26px"></dc-import></span><sc-if value="{{ hasTitle }}" hint-placeholder-val="{{ true }}"><span role="heading" aria-level="2" style="{{ titleStyle }}">{{ title }}</span></sc-if><sc-if value="{{ hasBody }}" hint-placeholder-val="{{ true }}"><span style="{{ bodyStyle }}">{{ body }}</span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/icon-hero/IconHero.tsx — 头图：带色底图标块 + 标题 + 正文，竖向堆叠（SIGLA-1604，ADR-0185）。
    // 危险确认 / 只读与开启交易说明 / 成功回执 / 占位与错误回退共用；横排状态行不是头图。
    // tone：short 危险（short-wash 底）· long 成功（long-wash 底）· info 说明（info 10%）· neutral 空态占位（fill-3 底、text-3 图标，只铺页面底上）。
    // size（inlineRem=14 换算）：sm = h-11 38.5 方块 / rounded-lg 10 / 图标 22 / 标题 title 16·21 / mb-3 10.5 / 正文 mt-1.5 5.25；
    //   md = h-14 49 / rounded-card 14 / 图标 26 / 标题 title / mb-3.5 12.25 / mt-1.5；lg = md 方块 + 标题 headline 20·26 / mb-4 14 / mt-2.5 8.75。
    // 正文 text-body 14 + leading-5（17.5）弱化色；align 默认居中，整屏确认流程页首用 start。meta 槽（地址块）稿不画。
    const TONE = { long: ['var(--long-wash)', 'var(--long)'], short: ['var(--short-wash)', 'var(--short)'], info: ['color-mix(in oklch, var(--info) 10%, transparent)', 'var(--info)'], neutral: ['var(--fill-3)', 'var(--text-3)'] };
    const SIZE = { sm: [38.5, 'var(--rad-lg)', 22, 16, 21, 10.5, 5.25], md: [49, 'var(--rad-card)', 26, 16, 21, 12.25, 5.25], lg: [49, 'var(--rad-card)', 26, 20, 26, 14, 8.75] };
    const [bg, iconColor] = TONE[this.props.tone ?? 'long'] ?? TONE.long;
    const [tile, radius, iconSize, fs, lh, tileGap, bodyGap] = SIZE[this.props.size ?? 'md'] ?? SIZE.md;
    const center = (this.props.align ?? 'center') === 'center';
    const title = this.props.title ?? 'Allowed';
    const body = this.props.body ?? 'Allowed on iPhone 17 Pro.';
    return {
      icon: this.props.icon ?? 'checkmark-circle-outline', iconSize, iconColor, title, hasTitle: !!title, body, hasBody: !!body,
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': center ? 'center' : 'flex-start', 'text-align': center ? 'center' : 'left', 'font-family': SANS }),
      tile: css({ width: tile + 'px', height: tile + 'px', 'margin-bottom': tileGap + 'px', display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'border-radius': radius, background: bg }),
      titleStyle: css({ 'font-size': fs + 'px', 'line-height': lh + 'px', 'font-weight': 700, color: 'var(--foreground)' }),
      bodyStyle: css({ 'margin-top': title ? bodyGap + 'px' : '0', 'font-size': '14px', 'line-height': '17.5px', color: 'var(--muted-foreground)' }),
    };
  }""",
)

C["TabBar"] = dict(
    title="TabBar", w=402, h=83,
    props={"active": {"editor": "enum", "options": ["Bot", "Trade", "Account", "Search", "None"], "default": "Trade"}},
    markup="""<nav aria-label="Main" style="{{ bar }}"><div style="{{ pill }}"><sc-for list="{{ tabs }}" as="t" hint-placeholder-count="3"><a href="{{ t.href }}" aria-label="{{ t.label }}" style="{{ t.style }}"><dc-import name="MobileIcon" icon-name="{{ t.icon }}" size="24" weight="{{ t.weight }}" color="{{ t.color }}" hint-size="24px,24px"></dc-import><span style="{{ t.labelStyle }}">{{ t.label }}</span></a></sc-for></div><a href="mobile-search.dc.html" aria-label="Search" style="{{ search }}"><dc-import name="MobileIcon" icon-name="search" size="24" weight="{{ searchWeight }}" color="{{ searchColor }}" hint-size="24px,24px"></dc-import></a></nav>""",
    body="""  renderVals() {
    // apps/mobile/src/screens/navigation/TabsLayout.tsx（expo-router NativeTabs：Liquid Glass 悬浮底板，系统字体；minimizeBehavior=never）
    // 导航简化（2026-11-07 稿先行，App 待实现）：只留 Bot / Trade / Account 三个 tab，Markets / Explore 入口去掉（Explore 屏与功能保留）；
    // 右侧加 iOS 26+ 原生搜索 tab（NativeTabs role="search"）= 独立玻璃圆钮 62×62，所有 tab 上都在，点开 mobile-search
    // 几何取 iOS 27 实测（FINDINGS §7 / §7.1）：底板总宽 360（左右各缩进 21）、高 62、底部占位 83；三 tab 胶囊 + 8 间距 + 搜索圆；选中项为胶囊内 54 高选中块
    // 图标 = iOS SF Symbols 实心款（TabsLayout 的 sf，SIGLA-1692）；搜索圆 = magnifyingglass；选中 / 未选中同一符号，区分靠 tint 与选中块
    // 未选中色由系统自适应（ADR-0157 Addendum 决策 5）：App 不传色，稿用 --muted-foreground 近似；active=None 给已去入口的屏（Markets / Explore）用
    const TABS = """ + json.dumps([["Bot", TAB_SF["bot"], "mobile-bot.dc.html"], ["Trade", TAB_SF["trade"], "mobile-trade-perp.dc.html"], ["Account", TAB_SF["portfolio"], "mobile-portfolio.dc.html"]]) + """;
    // 第 1 格键名仍是 Bot（路由 name: "bot"，各屏 active="Bot" 不动），显示文案 SIGLA-2135 起为 Chats（Bot 线程与私信同一列表）
    const TAB_LABEL = { Bot: 'Chats' };
    const active = this.props.active ?? 'Trade';
    const H = IOS['tab-bar-height'];
    const glass = { background: 'color-mix(in oklch, var(--card) 80%, transparent)', 'backdrop-filter': 'blur(24px)', 'box-shadow': 'var(--elevation-overlay)' };
    const searchOn = active === 'Search';
    return {
      bar: css({ margin: '0 var(--ios-tab-bar-inset)', height: 'var(--ios-tab-bar-height)', display: 'flex', gap: '8px', 'align-items': 'stretch' }),
      pill: css(Object.assign({ flex: 1, 'min-width': 0, 'border-radius': capsule(H) + 'px', display: 'grid', 'grid-template-columns': 'repeat(3, minmax(0, 1fr))', 'align-items': 'center', padding: '4px', 'box-sizing': 'border-box' }, glass)),
      search: css(Object.assign({ width: 'var(--ios-tab-bar-height)', 'flex-shrink': 0, 'border-radius': capsule(H) + 'px', display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'text-decoration': 'none' }, glass, searchOn ? { background: 'var(--primary-dim)' } : {})),
      searchWeight: searchOn ? 1.9 : 1.6, searchColor: searchOn ? 'var(--primary)' : 'var(--foreground)',
      tabs: TABS.map(([key, icon, href]) => { const on = key === active; const label = TAB_LABEL[key] ?? key; return { label, icon, href, weight: on ? 1.9 : 1.6, color: on ? 'var(--primary)' : 'var(--muted-foreground)', style: css({ height: 'calc(var(--ios-tab-bar-height) - 8px)', width: '100%', 'box-sizing': 'border-box', display: 'flex', 'flex-direction': 'column', 'align-items': 'center', 'justify-content': 'center', gap: '2px', 'border-radius': capsule(H - 8) + 'px', 'text-decoration': 'none', background: on ? 'var(--primary-dim)' : 'transparent' }), labelStyle: css({ 'font-family': 'system-ui, -apple-system, sans-serif', 'font-size': '10px', 'line-height': '12px', 'font-weight': on ? 600 : 500, color: on ? 'var(--primary)' : 'var(--muted-foreground)' }) }; }),
    };
  }""",
)

C["ThemeSwitch"] = dict(
    title="ThemeSwitch", w=300, h=56,
    props={},
    markup="""<div style="{{ wrap }}"><span style="{{ label }}">Theme</span><div role="radiogroup" aria-label="Theme" style="{{ track }}"><sc-for list="{{ opts }}" as="o" hint-placeholder-count="3"><button type="button" role="radio" aria-checked="{{ o.on }}" onClick="{{ o.pick }}" style="{{ o.style }}">{{ o.label }}</button></sc-for></div></div>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  componentDidMount() { this.sync = () => this.forceUpdate(); try { window.addEventListener('storage', this.sync); } catch (e) {} }
  componentWillUnmount() { try { window.removeEventListener('storage', this.sync); } catch (e) {} }
  renderVals() {
    // 设计稿专用（不对应 App 组件）：全画布主题开关。写同源 localStorage 的 sigla-design-theme，theme=auto 的 mobile 屏读它并监听 storage 事件，一键全切
    // storage 事件不回传给写入方自己的文档，故写完再在本文档补派一次，让同板外壳（开关板自身配色）也跟上
    const KEY = 'sigla-design-theme';
    let cur = 'mobile-dark';
    try { cur = localStorage.getItem(KEY) || 'mobile-dark'; } catch (e) {}
    const OPTS = [['mobile-dark', 'Dark'], ['mobile-light', 'Light'], ['system', 'System']];
    return {
      opts: OPTS.map(([v, label]) => { const on = v === cur; return { label, on, pick: () => { try { localStorage.setItem(KEY, v); } catch (e) {} try { window.dispatchEvent(new Event('storage')); } catch (e) {} this.forceUpdate(); }, style: css({ flex: 1, border: 'none', 'border-radius': '6px', padding: '6px 8px', background: on ? 'var(--chip)' : 'transparent', 'box-shadow': on ? 'var(--elevation-control)' : 'none', color: on ? 'var(--foreground)' : 'var(--muted-foreground)', 'font-family': SANS, 'font-weight': on ? 700 : 500, 'font-size': '14px' }) }; }),
      wrap: css({ display: 'flex', 'align-items': 'center', gap: '12px', padding: '10px 12px', 'box-sizing': 'border-box', width: '100%', 'border-radius': '12px', background: 'var(--background)', 'font-family': SANS }),
      label: css({ 'font-size': '14px', 'font-weight': 700, color: 'var(--foreground)' }),
      track: css({ flex: 1, display: 'flex', gap: '2px', padding: '3px', 'border-radius': '8px', background: 'var(--fill-2)' }),
    };
  }""",
)

# ---------- 容器与弹层件（SIGLA-1715）----------
# dc-import 不传子内容（canvas-mechanics），容器件改收结构化内容 props（editor null，default 给样例）：
# blocks = 内容块列表，每块 {type, …该 kit 件的 props}，块类型只收 kit 已有件（text / row / field / slider / button / callout / choice）。
# 屏里要的内容超出块类型时，仍按示例板的标记样板手搭。
BLOCK_TYPES = ["text", "row", "field", "slider", "button", "callout", "choice"]
BLOCKS_JS = """const BLOCK_TEXT = { body: ['14px', '20px'], label: ['12px', '18px'], title: ['16px', '21px'] };
const BLOCK_TONE = { default: 'var(--foreground)', muted: 'var(--muted-foreground)', subtle: 'var(--text-3)', short: 'var(--short)' };
// 每块补齐全部字段：dc-import 收到 undefined 会落回组件自己的样例默认值（Row 会冒出 Liq. Price）
const block = (b, i) => {
  const t = b.type ?? 'text';
  const selected = !!b.selected;
  return {
    key: i, isText: t === 'text', isRow: t === 'row', isField: t === 'field', isSlider: t === 'slider', isButton: t === 'button', isCallout: t === 'callout', isChoice: t === 'choice',
    text: b.text ?? '', label: b.label ?? '', value: b.value ?? '', sub: b.sub ?? '', unit: b.unit ?? '', title: b.title ?? '', body: b.body ?? '',
    tone: b.tone ?? (t === 'callout' ? 'warning' : t === 'slider' ? 'neutral' : 'default'), size: b.size ?? (t === 'button' ? 'large' : 'md'), variant: b.variant ?? 'accent',
    mono: b.mono ?? true, divider: !!b.divider, chevron: !!b.chevron, info: !!b.info, disabled: !!b.disabled, full: b.full ?? true,
    description: b.description ?? '', hasDescription: !!b.description, selected, role: b.role ?? 'radio',
    textStyle: css({ color: BLOCK_TONE[b.tone ?? 'muted'] ?? BLOCK_TONE.muted, 'font-size': (BLOCK_TEXT[b.size] ?? BLOCK_TEXT.body)[0], 'line-height': (BLOCK_TEXT[b.size] ?? BLOCK_TEXT.body)[1], 'font-weight': b.size === 'title' ? 700 : 400, 'text-align': b.align ?? 'left', 'padding-top': b.padTop ? b.padTop + 'px' : undefined }),
    // choice 行（ChoiceSheet）：py-3.5 · gap-3；选中 = 标签与勾 primary（照 ChoiceSheet.tsx）
    choiceStyle: css({ width: '100%', display: 'flex', 'align-items': b.description ? 'flex-start' : 'center', 'justify-content': 'space-between', gap: '10.5px', padding: '12.25px 0', border: 'none', background: 'transparent', 'text-align': 'left', 'font-family': SANS }),
    choiceLabelStyle: css({ color: selected ? 'var(--primary)' : b.tone === 'short' ? 'var(--short)' : 'var(--foreground)', 'font-size': '16px', 'line-height': '21px', 'font-weight': 700 }),
  };
};"""
BLOCKS_MARKUP = """<sc-for list="{{ blocks }}" as="b" hint-placeholder-count="3"><sc-if value="{{ b.isText }}" hint-placeholder-val="{{ false }}"><span style="{{ b.textStyle }}">{{ b.text }}</span></sc-if><sc-if value="{{ b.isRow }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileRow" label="{{ b.label }}" value="{{ b.value }}" sub="{{ b.sub }}" tone="{{ b.tone }}" size="{{ b.size }}" mono="{{ b.mono }}" divider="{{ b.divider }}" chevron="{{ b.chevron }}" info="{{ b.info }}" hint-size="100%,36px"></dc-import></sc-if><sc-if value="{{ b.isField }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileField" label="{{ b.label }}" value="{{ b.value }}" unit="{{ b.unit }}" size="{{ b.size }}" mono="{{ b.mono }}" hint-size="100%,52px"></dc-import></sc-if><sc-if value="{{ b.isSlider }}" hint-placeholder-val="{{ false }}"><dc-import name="MobilePercentSlider" value="{{ b.value }}" tone="{{ b.tone }}" hint-size="100%,47px"></dc-import></sc-if><sc-if value="{{ b.isButton }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileButton" label="{{ b.label }}" variant="{{ b.variant }}" size="{{ b.size }}" full="{{ b.full }}" disabled="{{ b.disabled }}" sub="{{ b.sub }}" hint-size="100%,50.33px"></dc-import></sc-if><sc-if value="{{ b.isCallout }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileCallout" tone="{{ b.tone }}" title="{{ b.title }}" body="{{ b.body }}" hint-size="100%,52px"></dc-import></sc-if><sc-if value="{{ b.isChoice }}" hint-placeholder-val="{{ false }}"><button type="button" role="{{ b.role }}" aria-checked="{{ b.selected }}" style="{{ b.choiceStyle }}"><span style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1.75px"><span style="{{ b.choiceLabelStyle }}">{{ b.label }}</span><sc-if value="{{ b.hasDescription }}" hint-placeholder-val="{{ false }}"><span style="color: var(--text-3); font-size: 12px; line-height: 19.5px">{{ b.description }}</span></sc-if></span><sc-if value="{{ b.selected }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="checkmark" size="18" color="var(--primary)" hint-size="18px,18px"></dc-import></sc-if></button></sc-if></sc-for>"""
BLOCKS_PROP = {"editor": None, "tsType": "Array<{ type: " + " | ".join(f'"{t}"' for t in BLOCK_TYPES) + "; [prop: string]: unknown }>"}

C["Card"] = dict(
    title="Card", w=360, h=110,
    props={"pad": {"editor": "enum", "options": ["none", "sm", "md", "lg", "xl", "row"], "default": "lg"},
           "radius": {"editor": "enum", "options": ["xs", "sm", "md", "lg", "xl", "card", "grouped", "sheet", "full"], "default": "card"},
           "selected": {"editor": "boolean", "default": False},
           "disabled": {"editor": "boolean", "default": False},
           "loading": {"editor": "boolean", "default": False},
           "gap": {"editor": "int", "default": 0, "min": 0, "max": 24},
           "blocks": BLOCKS_PROP},
    markup="""<div style="{{ style }}">""" + BLOCKS_MARKUP + """</div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/card/Card.tsx — 内容层填充面（不上玻璃，ADR-0203 决策 7）：bg-card · RAD 具名圆角 · pad 枚举档；
    // selected 底色抬到 fill；disabled（可点卡）降透明度 0.6，loading（动作在途）不降——「正在做」≠「做不了」。grouped = iOS inset grouped 分区实测圆角 26（FINDINGS §7，Android 回 14）。
    // 内容走 blocks（dc-import 不传子内容）：默认 Row 摘要样例
    """ + BLOCKS_JS + """
    const PAD = { none: '0', sm: '12px', md: '14px', lg: '16px', xl: '20px', row: '12px 14px' };
    const RADIUS = { xs: 'var(--rad-xs)', sm: 'var(--rad-sm)', md: 'var(--rad-md)', lg: 'var(--rad-lg)', xl: 'var(--rad-xl)', card: 'var(--rad-card)', grouped: 'var(--ios-grouped-radius)', sheet: 'var(--rad-sheet)', full: 'var(--rad-full)' };
    const blocks = this.props.blocks ?? [{ type: 'row', label: 'Entry Price', value: '99,120.8' }, { type: 'row', label: 'Unrealized PnL', value: '+$1,367.22', tone: 'long', divider: true }];
    return {
      blocks: blocks.map(block),
      style: css({ 'box-sizing': 'border-box', width: '100%', display: 'flex', 'flex-direction': 'column', gap: (this.props.gap ?? 0) + 'px', overflow: 'hidden', background: this.props.selected ? 'var(--fill)' : 'var(--card)', 'border-radius': RADIUS[this.props.radius ?? 'card'] ?? RADIUS.card, padding: PAD[this.props.pad ?? 'lg'] ?? PAD.lg, opacity: this.props.disabled && !this.props.loading ? 0.6 : 1, 'font-family': SANS }),
    };
  }""",
)

C["SettingsGroup"] = dict(
    title="SettingsGroup", w=360, h=220,
    props={"title": {"editor": "text", "default": "Appearance"},
           "caption": {"editor": "text", "default": ""},
           "footer": {"editor": "text", "default": ""},
           "rows": {"editor": None, "tsType": "Array<{ label: string; sub?: string; value?: string; control?: \"chevron\" | \"menu\" | \"toggle\" | \"toggle-off\" | \"none\"; dot?: boolean; trailingDot?: boolean; destructive?: boolean; last?: boolean }>"}},
    markup="""<div style="{{ wrap }}"><sc-if value="{{ hasTitle }}" hint-placeholder-val="{{ true }}"><span style="{{ titleStyle }}">{{ title }}</span></sc-if><sc-if value="{{ hasCaption }}" hint-placeholder-val="{{ false }}"><span style="{{ captionStyle }}">{{ caption }}</span></sc-if><div style="{{ card }}"><sc-for list="{{ rows }}" as="r" hint-placeholder-count="3"><dc-import name="MobileSettingsRow" label="{{ r.label }}" sub="{{ r.sub }}" value="{{ r.value }}" control="{{ r.control }}" last="{{ r.last }}" dot="{{ r.dot }}" trailing-dot="{{ r.trailingDot }}" destructive="{{ r.destructive }}" hint-size="100%,48px"></dc-import></sc-for></div><sc-if value="{{ hasFooter }}" hint-placeholder-val="{{ false }}"><span style="{{ footerStyle }}">{{ footer }}</span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/settings-group/SettingsGroup.tsx — 组标题（SectionTitle：句首大写 14/600 text-3，上 22 下 7 左右 3.5——mx-1 mb-2 @ inlineRem 14）
    // 或 HIG 页眉 caption（12/600 全大写，卡片上 7、左右 16）+ Card pad none · radius grouped（iOS 实测分区圆角 26，SIGLA-1715）+ 一列 SettingsRow，
    // 末行分隔线自动收掉（行显式 last 优先）+ 可选 footer（12 text-3，卡片下 7、左右 16）。灰底白卡由屏根 data-surface=grouped 给（ADR-0195）
    const rows = this.props.rows ?? [{ label: 'Theme', value: 'System', control: 'menu' }, { label: 'Language', value: 'English' }, { label: 'Haptics', control: 'toggle' }];
    const title = this.props.title ?? 'Appearance';
    const caption = this.props.caption ?? '';
    const footer = this.props.footer ?? '';
    return {
      title, hasTitle: !!title && !caption, caption, hasCaption: !!caption, footer, hasFooter: !!footer,
      rows: rows.map((r, i) => ({ label: r.label ?? '', sub: r.sub ?? '', value: r.value ?? '', control: r.control ?? 'chevron', last: r.last ?? i === rows.length - 1, dot: !!r.dot, trailingDot: !!r.trailingDot, destructive: !!r.destructive })),
      wrap: css({ display: 'flex', 'flex-direction': 'column', width: '100%', 'font-family': SANS }),
      titleStyle: css({ margin: '22px 3.5px 7px', color: 'var(--text-3)', 'font-size': '14px', 'line-height': '18px', 'font-weight': 600 }),
      captionStyle: css({ margin: '0 0 7px', padding: '0 16px', color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px', 'font-weight': 600, 'text-transform': 'uppercase', 'letter-spacing': '0.025em' }),
      card: css({ background: 'var(--card)', 'border-radius': 'var(--ios-grouped-radius)', overflow: 'hidden' }),
      footerStyle: css({ margin: '7px 0 0', padding: '0 16px', color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px' }),
    };
  }""",
)

C["BottomActionBar"] = dict(
    title="BottomActionBar", w=402, h=107,
    props={"variant": {"editor": "enum", "options": ["split", "stack"], "default": "split"},
           "note": {"editor": "text", "default": ""},
           "actions": {"editor": None, "tsType": "Array<{ label: string; variant?: string; disabled?: boolean; sub?: string }>"}},
    markup="""<div style="{{ bar }}"><sc-for list="{{ actions }}" as="a" hint-placeholder-count="2"><div style="{{ slot }}"><dc-import name="MobileButton" label="{{ a.label }}" variant="{{ a.variant }}" size="large" full="{{ yes }}" disabled="{{ a.disabled }}" sub="{{ a.sub }}" hint-size="100%,50.33px"></dc-import></div></sc-for><sc-if value="{{ hasNote }}" hint-placeholder-val="{{ false }}"><span style="{{ noteStyle }}">{{ note }}</span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/bottom-action-bar/BottomActionBar.tsx — 屏底吸附操作栏（排在 flex 列末尾，不悬浮）：
    // hairline 顶边 · bg-background · px-4 14 / pt-3 10.5 / gap-2.5 8.75（inlineRem=14）· 底距 = home indicator 34 + 12。
    // split = 子项横排等分；stack = 竖排（单主按钮 / 主次叠放 / 说明句）。内容层，不上玻璃（ADR-0203 决策 7）
    const split = (this.props.variant ?? 'split') === 'split';
    const actions = this.props.actions ?? (split ? [{ label: 'Buy / Long', variant: 'up' }, { label: 'Sell / Short', variant: 'down' }] : [{ label: 'Continue' }]);
    const note = this.props.note ?? '';
    return {
      yes: true, note, hasNote: !!note,
      actions: actions.map((a) => ({ label: a.label ?? '', variant: a.variant ?? 'accent', disabled: !!a.disabled, sub: a.sub ?? '' })),
      bar: css({ 'box-sizing': 'border-box', width: '100%', display: 'flex', 'flex-direction': split ? 'row' : 'column', gap: '8.75px', padding: '10.5px 14px ' + (34 + 12) + 'px', 'border-top': '1px solid var(--hair)', background: 'var(--background)', 'font-family': SANS }),
      slot: css({ flex: split ? 1 : undefined, 'min-width': 0 }),
      noteStyle: css({ 'text-align': 'center', color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px' }),
    };
  }""",
)

# 系统菜单（UIMenu）几何：iOS 27.0 模拟器实测（SIGLA-1726；docs/spikes/2026-10-27-ios27-mobile-kit-gap/FINDINGS.md §8.2，截图 ios27-probe/menu-selection.png · menu-actions.png）：
# 宽 250（短标签；长标签由系统撑宽）· 外圆角 34 · 面板上下内边距 10、左右 0（行满宽）· 条目行高 42 · 条目 17 常规。
# 标签左缘（距面板）：选择型（勾在前）43 = 18 + 勾槽 17 + 8；带字形 64 = 28 + 字形槽 24 + 12（勾心 ≈26.5、字形心 ≈40，按截图量）。
# 底 = 不透明 card + elevation-overlay（ADR-0195 浮出菜单 elevated；系统玻璃由系统给，canvas 不仿，材质判官是模拟器）。字体走系统（原生控件）。
MENU_JS = """const MENU_FONT = 'system-ui, -apple-system, sans-serif';
const menuPanel = () => css({ 'box-sizing': 'border-box', width: 'var(--ios-menu-width)', padding: 'var(--ios-menu-padding) 0', 'border-radius': 'var(--ios-menu-radius)', background: 'var(--card)', 'box-shadow': 'var(--elevation-overlay)', display: 'flex', 'flex-direction': 'column', 'font-family': MENU_FONT });
// 行首留白 lead + 勾 / 字形槽 slot + 槽到标签 gap = 标签缩进：选择型 18 + 17 + 8 = 43，带字形 28 + 24 + 12 = 64。行尾 16 未实测，只管长标签截断
const MENU_GEOM = { check: { lead: 18, slot: 17, gap: 8 }, glyph: { lead: 28, slot: 24, gap: 12 } };
const menuRow = (color, g) => css({ 'box-sizing': 'border-box', width: '100%', 'min-height': 'var(--ios-menu-row)', padding: '0 16px 0 ' + g.lead + 'px', border: 'none', background: 'transparent', display: 'flex', 'align-items': 'center', gap: g.gap + 'px', color, 'font-family': MENU_FONT, 'font-size': '17px', 'line-height': '22px', 'font-weight': 400, 'text-align': 'left' });
const menuSlot = (g) => css({ width: g.slot + 'px', height: '17px', 'flex-shrink': 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center' });"""

C["Menu"] = dict(
    title="Menu", w=250, h=228,
    props={"label": {"editor": "text", "default": "30D"},
           "items": {"editor": "text", "default": "7D,30D,90D,All"},
           "selected": {"editor": "text", "default": "30D"},
           "open": {"editor": "boolean", "default": True},
           "align": {"editor": "enum", "options": ["leading", "trailing"], "default": "leading"}},
    markup="""<div style="{{ wrap }}"><dc-import name="MobileDropButton" label="{{ label }}" hint-size="80px,32px"></dc-import><sc-if value="{{ open }}" hint-placeholder-val="{{ true }}"><div role="menu" data-level="elevated" aria-label="{{ label }}" style="{{ panel }}"><sc-for list="{{ rows }}" as="r" hint-placeholder-count="4"><button type="button" role="menuitemradio" aria-checked="{{ r.on }}" onClick="{{ r.pick }}" style="{{ r.style }}"><span style="{{ checkSlot }}"><sc-if value="{{ r.on }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="checkmark" size="17" weight="2.4" color="var(--primary)" hint-size="17px,17px"></dc-import></sc-if></span><span>{{ r.label }}</span></button></sc-for></div></sc-if></div>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/menu/Menu.tsx — iOS = 原生 pull-down UIMenu（@expo/ui SwiftUI Menu + inline Picker）：点触发件弹出、当前档打勾；
    // 勾用中性 --primary（选中态不用品牌青，ADR-0203 修订 2026-10-29），勾位在标签前（选择型菜单）。条目只有标签（MenuOption 无说明句）。
    // Android 退化成 ChoiceSheet（见 MobileChoiceSheet）。open 是设计杠杆：画布上看展开态；点条目可切选中
    """ + MENU_JS + """
    const items = String(this.props.items ?? '7D,30D,90D,All').split(',').map((s) => s.trim()).filter(Boolean);
    const cur = this.state.selected ?? this.props.selected ?? '30D';
    return {
      label: this.props.label ?? cur, open: this.props.open ?? true,
      rows: items.map((label) => ({ label, on: label === cur, pick: () => this.setState({ selected: label }), style: menuRow('var(--foreground)', MENU_GEOM.check) })),
      wrap: css({ display: 'inline-flex', 'flex-direction': 'column', 'align-items': (this.props.align ?? 'leading') === 'trailing' ? 'flex-end' : 'flex-start', gap: '8px', width: 'var(--ios-menu-width)' }),
      panel: menuPanel(),
      checkSlot: menuSlot(MENU_GEOM.check),
    };
  }""",
)

C["ContextMenu"] = dict(
    title="ContextMenu", w=402, h=420,
    props={"dim": {"editor": "boolean", "default": True},
           "side": {"editor": "enum", "options": ["leading", "trailing"], "default": "leading"},
           "preview": BLOCKS_PROP,
           "actions": {"editor": None, "tsType": "Array<{ label: string; icon?: string; tone?: \"short\" }>"}},
    markup="""<div style="{{ wrap }}"><sc-if value="{{ dim }}" hint-placeholder-val="{{ true }}"><div aria-hidden="true" style="{{ scrim }}"></div></sc-if><div style="{{ stack }}"><div style="{{ previewStyle }}">""" + BLOCKS_MARKUP.replace("{{ blocks }}", "{{ preview }}") + """</div><div role="menu" data-level="elevated" style="{{ panel }}"><sc-for list="{{ actions }}" as="a" hint-placeholder-count="3"><button type="button" role="menuitem" style="{{ a.style }}"><span style="{{ iconSlot }}"><sc-if value="{{ a.hasIcon }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileIcon" icon-name="{{ a.icon }}" size="17" color="{{ a.color }}" hint-size="17px,17px"></dc-import></sc-if></span><span>{{ a.label }}</span></button></sc-for></div></div></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/context-menu/ContextMenu.tsx — iOS = 原生 UIContextMenuInteraction（@expo/ui SwiftUI ContextMenu）：
    // 长按内容浮起预览 + 动作列表；tone short = 系统 destructive（红字）；字形（SF Symbol）在标签前。背后压暗 + 模糊（Figma Context Menu - Dimming Overlay）。
    // 菜单几何同 MobileMenu（宽 250 / 行 42 / 外圆角 34）；字形槽恒占位，标签缩进 64（系统对齐整列，缺字形的条目也不左移）。icon 取 kit 图标名（MobileIcon 按 SF 对照画），代码侧是 SF Symbol systemImage。Android 退化成动作列表 ChoiceSheet（无预览，见 MobileChoiceSheet value 留空）
    """ + BLOCKS_JS + "\n    " + MENU_JS + """
    const preview = this.props.preview ?? [{ type: 'row', label: 'Morning Brief', value: 'Active', tone: 'long', mono: false }, { type: 'text', text: 'Every day · 08:00', size: 'label', tone: 'subtle' }];
    const actions = this.props.actions ?? [{ label: 'Rename', icon: 'pencil' }, { label: 'Duplicate', icon: 'copy-outline' }, { label: 'Delete', icon: 'trash-outline', tone: 'short' }];
    const trailing = (this.props.side ?? 'leading') === 'trailing';
    return {
      dim: this.props.dim ?? true, preview: preview.map(block),
      actions: actions.map((a) => { const color = a.tone === 'short' ? 'var(--short)' : 'var(--foreground)'; return { label: a.label ?? '', icon: a.icon ?? '', hasIcon: !!a.icon, color, style: menuRow(color, MENU_GEOM.glyph) }; }),
      wrap: css({ position: 'relative', width: '402px', height: '420px', overflow: 'hidden' }),
      scrim: css({ position: 'absolute', inset: 0, background: 'var(--scrim)', 'backdrop-filter': 'blur(12px)' }),
      stack: css({ position: 'absolute', left: '16px', right: '16px', top: '24px', display: 'flex', 'flex-direction': 'column', 'align-items': trailing ? 'flex-end' : 'flex-start', gap: '10px' }),
      previewStyle: css({ 'box-sizing': 'border-box', width: '100%', padding: '14px', 'border-radius': 'var(--rad-card)', background: 'var(--card)', display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-family': SANS }),
      panel: menuPanel(), iconSlot: menuSlot(MENU_GEOM.glyph),
    };
  }""",
)

# sheet 外观对齐 iOS 27（ADR-0203 决策 6 / SIGLA-1690，apps/mobile/src/ui/infra/sheet-host/sheetMetrics.ts 的 sheetChrome）：
# 两档内容底距 = sheetBottomPadding（home indicator 34 + 8）。medium（部分高度）左右底缩进 8 · 圆角 上 38 / 下 54（与屏幕圆角 62 同心）· Liquid Glass 底（material=solid 即 iOS < 26：background 实色 + elevation-modal）；
# large（满高，顶到 topInset = 实测安全区 62，FINDINGS §7）贴边 · 上圆角 38、底部无圆角 · 不透明 background + elevation-modal。抓手 60×4 胶囊。Android 维持旧外观（不画）。
SHEET_PROPS = {"detent": {"editor": "enum", "options": ["medium", "large"], "default": "medium"},
               "material": {"editor": "enum", "options": ["glass", "solid"], "default": "glass"},
               "surface": {"editor": "enum", "options": ["plain", "grouped"], "default": "plain"},
               "backdrop": {"editor": "boolean", "default": True},
               "dismissHref": {"editor": None, "tsType": "string"}}
SHEET_FRAME_JS = """const sheetFrame = (p) => {
  const large = (p.detent ?? 'medium') === 'large';
  const glass = !large && (p.material ?? 'glass') === 'glass';
  const href = p.dismissHref ?? '';
  return {
    backdrop: p.backdrop ?? true, dismissHref: href, grouped: p.surface === 'grouped', plainSurface: p.surface !== 'grouped', scrimLink: !!href && (p.backdrop ?? true), scrimPlain: !href && (p.backdrop ?? true),
    root: css({ position: 'relative', width: '402px', height: '874px', overflow: 'hidden', 'font-family': SANS, color: 'var(--foreground)' }),
    scrim: css({ position: 'absolute', inset: 0, background: 'var(--scrim)', display: 'block' }),
    panel: css(Object.assign(large
      ? { left: 0, right: 0, top: 'var(--ios-sheet-large-top)', bottom: 0, 'border-radius': 'var(--ios-sheet-radius) var(--ios-sheet-radius) 0 0', 'padding-bottom': '42px' }
      : { left: 'var(--ios-sheet-inset)', right: 'var(--ios-sheet-inset)', bottom: 'var(--ios-sheet-inset)', 'max-height': '804px', 'border-radius': 'var(--ios-sheet-radius) var(--ios-sheet-radius) var(--ios-sheet-radius-bottom) var(--ios-sheet-radius-bottom)', 'padding-bottom': '42px' },
      // 不画把手（照 Sheet.tsx grabber={false}：全仓 sheet 单档，把手暗示不存在的拖高操作）；原把手位留 10px 顶距
      { position: 'absolute', overflow: 'hidden', 'box-sizing': 'border-box', display: 'flex', 'flex-direction': 'column', 'padding-top': '10px' },
      glass ? { background: 'color-mix(in oklch, var(--background) 72%, transparent)', 'backdrop-filter': 'blur(30px) saturate(1.8)' } : { background: 'var(--background)', 'box-shadow': 'var(--elevation-modal)' })),
  };
};"""
SHEET_SCRIM = """<div style="{{ root }}"><sc-if value="{{ scrimLink }}" hint-placeholder-val="{{ false }}"><a href="{{ dismissHref }}" aria-label="Close" style="{{ scrim }}"></a></sc-if><sc-if value="{{ scrimPlain }}" hint-placeholder-val="{{ true }}"><div aria-hidden="true" style="{{ scrim }}"></div></sc-if>"""
SHEET_PANEL_OPEN = """<div role="dialog" data-level="elevated" aria-label="{{ title }}" style="{{ panel }}">"""


def sheet_frame(inner):
    # data-surface 不收洞值（design:lint 只认字面 grouped / chat）：面板按 surface 分两支，grouped 支外包 display: contents 的作用域层
    panel = SHEET_PANEL_OPEN + inner + "</div>"
    return (SHEET_SCRIM + '<sc-if value="{{ grouped }}" hint-placeholder-val="{{ false }}"><div data-surface="grouped" style="display: contents">' + panel + "</div></sc-if>"
            + '<sc-if value="{{ plainSurface }}" hint-placeholder-val="{{ true }}">' + panel + "</sc-if></div>")
SHEET_HEADER = """<dc-import name="MobileSheetHeader" title="{{ title }}" back="{{ back }}" close="{{ close }}" cancel="{{ cancel }}" done="{{ done }}" done-disabled="{{ doneDisabled }}" right="{{ headerRight }}" hint-size="100%,52px"></dc-import>"""

C["Sheet"] = dict(
    title="Sheet", w=402, h=874,
    props=dict(SHEET_PROPS, **{
        "title": {"editor": "text", "default": "Close position"},
        "back": {"editor": "boolean", "default": False},
        "close": {"editor": "boolean", "default": False},
        "cancel": {"editor": "text", "default": ""},
        "done": {"editor": "text", "default": ""},
        "doneDisabled": {"editor": "boolean", "default": False},
        "headerRight": {"editor": "text", "default": ""},
        "gap": {"editor": "int", "default": 12, "min": 0, "max": 24},
        "padBottom": {"editor": "float", "default": 0},
        "blocks": BLOCKS_PROP}),
    markup=sheet_frame(SHEET_HEADER + """<div style="{{ bodyStyle }}">""" + BLOCKS_MARKUP + """</div>"""),
    body="""  renderVals() {
    // apps/mobile/src/ui/infra/sheet-host/sheetHost.tsx（gorhom 宿主 + sheetChrome 外形）+ patterns/sheet-header/SheetHeader.tsx 开头；
    // 整块 402×874 覆盖层：宿主屏把背景屏 dc-import 进来，再把本件叠在 inset 0（dismissHref 给了 = 点 scrim 回背景屏）。
    // 内容走 blocks（dc-import 不传子内容），body 左右 17.5（px-5，与 SheetHeader 标题对齐）；超出块类型的 sheet 用示例板标记样板手搭
    """ + BLOCKS_JS + "\n    " + SHEET_FRAME_JS + """
    const blocks = this.props.blocks ?? [{ type: 'field', label: 'Close Size', value: '0.412', unit: 'BTC' }, { type: 'slider', value: 100 }, { type: 'row', label: 'Est. PnL', value: '+$1,367.22', tone: 'long' }, { type: 'button', label: 'Market Close' }];
    return Object.assign(sheetFrame(this.props), {
      title: this.props.title ?? 'Close position', back: !!this.props.back, close: !!this.props.close, cancel: this.props.cancel ?? '', done: this.props.done ?? '', doneDisabled: !!this.props.doneDisabled, headerRight: this.props.headerRight ?? '',
      blocks: blocks.map(block),
      bodyStyle: css({ padding: '0 17.5px ' + (this.props.padBottom ?? 0) + 'px', display: 'flex', 'flex-direction': 'column', gap: (this.props.gap ?? 12) + 'px', 'overflow-y': 'auto', 'min-height': 0 }),
    });
  }""",
)

C["ChoiceSheet"] = dict(
    title="ChoiceSheet", w=402, h=874,
    props=dict(SHEET_PROPS, **{
        "title": {"editor": "text", "default": "Size unit"},
        "value": {"editor": "text", "default": "base"},
        "headerRight": {"editor": "text", "default": ""},
        "footer": {"editor": "text", "default": ""},
        "options": {"editor": None, "tsType": "Array<{ value: string; label: string; description?: string; tone?: \"short\" }>"}}),
    markup="""<dc-import name="MobileSheet" title="{{ title }}" detent="{{ detent }}" material="{{ material }}" surface="{{ surface }}" backdrop="{{ backdrop }}" dismiss-href="{{ dismissHref }}" header-right="{{ headerRight }}" gap="0" blocks="{{ blocks }}" hint-size="402px,874px"></dc-import>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/patterns/choice-sheet/ChoiceSheet.tsx — 「一列选项 + 当前档打勾」单选 sheet，fitToContents（medium 档）：
    // SheetHeader（可带 headerRight 动作，如 Reset）+ 选项行（16/700 标签 · 可选 12 说明句 · 选中 = primary 标签 + 勾）+ 可选脚注（12/18 text-3）。
    // value 留空 = 动作列表（无勾、行 role=menuitem，tone short 红字）：Menu / ContextMenu 在 Android 上退化到这里
    const options = this.props.options ?? [{ value: 'base', label: 'BTC', description: 'Enter the order size in the base asset.' }, { value: 'quote', label: 'USDC', description: 'Enter the order size in USDC; the base size is derived at the order price.' }];
    const value = this.props.value ?? 'base';
    const list = !value;
    const footer = this.props.footer ?? '';
    const blocks = options.map((o) => ({ type: 'choice', label: o.label, description: o.description, tone: o.tone, selected: !list && o.value === value, role: list ? 'menuitem' : 'radio' }));
    if (footer) blocks.push({ type: 'text', text: footer, size: 'label', tone: 'subtle', padTop: 5.25 });
    return {
      title: this.props.title ?? 'Size unit', detent: 'medium', material: this.props.material ?? 'glass', surface: this.props.surface ?? 'plain', backdrop: this.props.backdrop ?? true, dismissHref: this.props.dismissHref ?? '', headerRight: this.props.headerRight ?? '',
      blocks,
    };
  }""",
)

C["InfoSheet"] = dict(
    title="InfoSheet", w=402, h=874,
    props=dict(SHEET_PROPS, **{
        "title": {"editor": "text", "default": "Liquidation price"},
        "description": {"editor": "text", "default": "If the mark price reaches this level, your position is liquidated. It moves with your margin and the funding you pay or receive."},
        "doneLabel": {"editor": "text", "default": "Done"}}),
    markup="""<dc-import name="MobileSheet" title="{{ title }}" detent="medium" material="{{ material }}" surface="{{ surface }}" backdrop="{{ backdrop }}" dismiss-href="{{ dismissHref }}" gap="17.5" pad-bottom="3.5" blocks="{{ blocks }}" hint-size="402px,874px"></dc-import>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/info-sheet/InfoSheet.tsx — 触屏 Tooltip 等价物：点信息图标拉起，SheetHeader 标题 + 说明（14/20 muted）+ Done（accent large 满宽），
    // 段间 gap-5 17.5。fitToContents（medium 档）
    return {
      title: this.props.title ?? 'Liquidation price', material: this.props.material ?? 'glass', surface: this.props.surface ?? 'plain', backdrop: this.props.backdrop ?? true, dismissHref: this.props.dismissHref ?? '',
      blocks: [{ type: 'text', text: this.props.description ?? 'If the mark price reaches this level, your position is liquidated. It moves with your margin and the funding you pay or receive.', size: 'body', tone: 'muted' }, { type: 'button', label: this.props.doneLabel ?? 'Done' }],
    };
  }""",
)

# ---------- 状态与结构件（SIGLA-1716）----------
# 状态族（Spinner / Skeleton / LoadingPanel / StatePanel / ErrorCard）与结构件（Divider / SectionTitle / SortHeader）。
# 都是内容层件，iOS 无对应系统件（Spinner 除外，它就是系统 ActivityIndicator）；几何取 src/ui 源码，inlineRem 14 换算（1 档 = 3.5px）。
RAD_JS = "const RADIUS = { xs: 'var(--rad-xs)', sm: 'var(--rad-sm)', md: 'var(--rad-md)', lg: 'var(--rad-lg)', xl: 'var(--rad-xl)', card: 'var(--rad-card)', sheet: 'var(--rad-sheet)', full: 'var(--rad-full)' };"


def _read_type_ramp():
    # 字号阶梯不另抄：读 App 的生成物 typeRamp.generated.ts（源 packages/design-tokens MOBILE_TYPE_RAMP），键 camelCase → 档名 kebab
    src = (_REPO / "apps/mobile/src/platform/theme/typeRamp.generated.ts").read_text()
    rows = re.findall(r"^\s*(\w+): \{ size: (\d+), lineHeight: (\d+) \},?$", src, re.M)
    assert rows, "typeRamp.generated.ts 格式变了"
    return {re.sub(r"[A-Z]", lambda m: "-" + m.group(0).lower(), k): [int(a), int(b)] for k, a, b in rows}


TYPE_RAMP = _read_type_ramp()

C["Spinner"] = dict(
    title="Spinner", w=20, h=20,
    props={"tone": {"editor": "enum", "options": ["accent", "neutral"], "default": "accent"}},
    markup='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" style="{{ style }}">' + _SPOKES + "</svg>",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/spinner/Spinner.tsx — 系统 ActivityIndicator small 档（iOS 20pt，外观由系统给）；
    // 颜色只按 tone 取：accent = --primary（页 / 区块 / sheet 加载）· neutral = --muted-foreground（次要在途）。按钮内转圈归 Button loading，不在这里选色；
    // 读屏不念转圈本身（同代码不传 accessibilityLabel 时），进度条语义归宿主（LoadingPanel）
    const TONE = { accent: 'var(--primary)', neutral: 'var(--muted-foreground)' };
    return { style: css({ display: 'block', 'flex-shrink': 0, color: TONE[this.props.tone ?? 'accent'] ?? TONE.accent }) };
  }""",
)

C["Skeleton"] = dict(
    title="Skeleton", w=128, h=16,
    props={"width": {"editor": "text", "default": "128px"},
           "height": {"editor": "int", "default": 16, "min": 1, "max": 200},
           "matchText": {"editor": "enum", "options": [""] + list(TYPE_RAMP), "default": ""},
           "radius": {"editor": "enum", "options": ["xs", "sm", "md", "lg", "xl", "card", "sheet", "full"], "default": "xs"},
           "animated": {"editor": "boolean", "default": True}},
    markup="""<span aria-hidden="true" style="{{ style }}"></span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/skeleton/Skeleton.tsx — bg-fill-2 色块（半透明，叠在页面底与卡片上都显形，ADR-0195）；
    // App 里尺寸 / 圆角无默认值，照就绪态逐块排（className）；canvas 的默认值只是样例；matchText = 就绪态那行字的字号档，高度取该档行高。
    // animated：App 里脉冲 opacity 1 → 0.5（2s），false = 静态占位；canvas 画静帧，两者同形
    """ + RAD_JS + """
    const RAMP = """ + json.dumps(TYPE_RAMP) + """;
    const ramp = RAMP[this.props.matchText ?? ''];
    return {
      style: css({ display: 'block', 'flex-shrink': 0, width: this.props.width ?? '128px', height: (ramp ? ramp[1] : (this.props.height ?? 16)) + 'px', 'border-radius': RADIUS[this.props.radius ?? 'xs'] ?? RADIUS.xs, background: 'var(--fill-2)' }),
    };
  }""",
)

C["LoadingPanel"] = dict(
    title="LoadingPanel", w=360, h=97,
    props={"label": {"editor": "text", "default": ""},
           "fill": {"editor": "boolean", "default": False}},
    markup="""<div role="progressbar" aria-busy="true" aria-label="{{ a11y }}" style="{{ wrap }}"><dc-import name="MobileSpinner" tone="accent" hint-size="20px,20px"></dc-import><sc-if value="{{ hasLabel }}" hint-placeholder-val="{{ false }}"><span style="{{ labelStyle }}">{{ label }}</span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/loading-panel/LoadingPanel.tsx — 版式未定时的「转圈 + 可选一句说明」：gap-2 7 · 区块内 px-4 py-10（14 / 35）；
    // fill = 撑满父容器垂直居中（整屏级加载，px-8 28），不画底色。说明 label 12/16 muted
    const label = this.props.label ?? '';
    const fill = !!this.props.fill;
    return {
      label, hasLabel: !!label, a11y: label || 'Loading…',
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', gap: '7px', 'box-sizing': 'border-box', width: '100%', height: fill ? '100%' : undefined, 'justify-content': fill ? 'center' : undefined, padding: fill ? '0 28px' : '35px 14px', 'font-family': SANS }),
      labelStyle: css({ color: 'var(--muted-foreground)', 'font-size': '12px', 'line-height': '16px', 'text-align': 'center' }),
    };
  }""",
)

# RetryRow（StatePanel / ErrorCard / DegradedNotice 共用）：在途时按钮前一行「Retrying…」，按钮 surface regular 置灰；按钮文案不换
RETRY_MARKUP = """<sc-if value="{{ retry }}" hint-placeholder-val="{{ true }}"><span style="display: flex; align-items: center; gap: 7px"><sc-if value="{{ retrying }}" hint-placeholder-val="{{ false }}"><span style="color: var(--text-3); font-size: 12px; line-height: 16px">Retrying…</span></sc-if><dc-import name="MobileButton" variant="surface" size="regular" label="Retry" disabled="{{ retrying }}" hint-size="64px,34.33px"></dc-import></span></sc-if>"""

C["StatePanel"] = dict(
    title="StatePanel", w=360, h=139,
    props={"message": {"editor": "text", "default": "No trades yet"},
           "title": {"editor": "text", "default": ""},
           "tone": {"editor": "enum", "options": ["neutral", "short"], "default": "neutral"},
           "size": {"editor": "enum", "options": ["md", "sm"], "default": "md"},
           "fill": {"editor": "boolean", "default": False},
           "retry": {"editor": "boolean", "default": False},
           "retrying": {"editor": "boolean", "default": False}},
    markup="""<div style="{{ wrap }}"><sc-if value="{{ hasTitle }}" hint-placeholder-val="{{ false }}"><span style="{{ titleStyle }}">{{ title }}</span></sc-if><span style="{{ messageStyle }}">{{ message }}</span>""" + RETRY_MARKUP + """</div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/state-panel/StatePanel.tsx — 列表 / 区块「没有行可画」时的居中文字：空态、文案式加载、读失败 + 重试共用一个版式。
    // md = 列表空态位 gap-3 px-4 py-10（10.5 / 14 / 35），说明 body 14/18；sm = 区块内紧凑位 gap-2 py-6（7 / 21），说明 label 12/16；
    // fill = 整屏级（撑满垂直居中，gap-3 px-8 py-16：10.5 / 28 / 56），不画底色。title = 16/21 粗体 foreground；tone short = 失败句红字。
    // retry = 带 RetryRow（失败态必须给出路）；retrying = 在途（按钮置灰 + Retrying…）
    const size = this.props.size === 'sm' ? 'sm' : 'md';
    const fill = !!this.props.fill;
    const title = this.props.title ?? '';
    const FRAME = { md: ['10.5px', '35px 14px'], sm: ['7px', '21px 14px'] };
    const [gap, pad] = fill ? ['10.5px', '56px 28px'] : FRAME[size];
    return {
      title, hasTitle: !!title, message: this.props.message ?? 'No trades yet', retry: !!this.props.retry, retrying: !!this.props.retrying,
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', gap, padding: pad, 'box-sizing': 'border-box', width: '100%', height: fill ? '100%' : undefined, 'justify-content': fill ? 'center' : undefined, 'font-family': SANS }),
      titleStyle: css({ color: 'var(--foreground)', 'font-size': '16px', 'line-height': '21px', 'font-weight': 700, 'text-align': 'center' }),
      messageStyle: css({ color: this.props.tone === 'short' ? 'var(--short)' : 'var(--muted-foreground)', 'font-size': size === 'sm' ? '12px' : '14px', 'line-height': size === 'sm' ? '16px' : '18px', 'text-align': 'center' }),
    };
  }""",
)

C["ErrorCard"] = dict(
    title="ErrorCard", w=360, h=170,
    props={"message": {"editor": "text", "default": "Could not load trade history"},
           "hint": {"editor": "text", "default": ""},
           "variant": {"editor": "enum", "options": ["plain", "card"], "default": "plain"},
           "retrying": {"editor": "boolean", "default": False}},
    markup="""<div role="alert" style="{{ wrap }}"><dc-import name="MobileIcon" icon-name="cloud-offline-outline" size="22" color="var(--text-3)" hint-size="22px,22px"></dc-import><span style="{{ messageStyle }}">{{ message }}</span><sc-if value="{{ hasHint }}" hint-placeholder-val="{{ false }}"><span style="{{ hintStyle }}">{{ hint }}</span></sc-if>""" + RETRY_MARKUP + """</div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/error-card/ErrorCard.tsx — 终态失败：断网图标 22 text-3 + 红字说明 body + 可选弱提示 label text-3 + 重试（恒在）；
    // 用于「零行会被误读成金融结论」的面。plain = 铺在列表内容位（gap-2 py-10：7 / 35）；card = 自带 Card 面（bg-card · rad-card · pad lg 16，内 py-2 7）
    const card = this.props.variant === 'card';
    const hint = this.props.hint ?? '';
    return {
      message: this.props.message ?? 'Could not load trade history', hint, hasHint: !!hint, retry: true, retrying: !!this.props.retrying,
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', gap: '7px', 'box-sizing': 'border-box', width: '100%', padding: card ? '23px 16px' : '35px 0', background: card ? 'var(--card)' : undefined, 'border-radius': card ? 'var(--rad-card)' : undefined, 'font-family': SANS }),
      messageStyle: css({ color: 'var(--short)', 'font-size': '14px', 'line-height': '18px', 'text-align': 'center' }),
      hintStyle: css({ color: 'var(--text-3)', 'font-size': '12px', 'line-height': '16px', 'text-align': 'center' }),
    };
  }""",
)

C["Divider"] = dict(
    title="Divider", w=360, h=1,
    props={"orientation": {"editor": "enum", "options": ["horizontal", "vertical"], "default": "horizontal"},
           "length": {"editor": "int", "default": 0, "min": 0, "max": 400}},
    markup="""<span aria-hidden="true" style="{{ style }}"></span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/divider/Divider.tsx — 1px --hair 细线，纯装饰。horizontal 撑满宽；vertical 默认撑满父容器交叉轴（self-stretch），
    // 短竖线由调用方给高度（length，0 = 撑满）。键值行之间走 Row divider、设置项之间由 SettingsGroup 自管，不用本件
    const vertical = this.props.orientation === 'vertical';
    const len = this.props.length ?? 0;
    return {
      style: css({ display: 'block', 'flex-shrink': 0, background: 'var(--hair)', width: vertical ? '1px' : (len ? len + 'px' : '100%'), height: vertical ? (len ? len + 'px' : 'auto') : '1px', 'align-self': vertical && !len ? 'stretch' : undefined }),
    };
  }""",
)

C["SectionTitle"] = dict(
    title="SectionTitle", w=360, h=47,
    props={"text": {"editor": "text", "default": "Appearance"}},
    markup="""<span style="{{ style }}">{{ text }}</span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/primitives/section-title/SectionTitle.tsx — 偏好页组标题：句首大写（不转全大写）· body 14/18 · 600 · text-3；
    // 上 22 / 下 7 / 左右 3.5（mt-[22px] mb-2 mx-1 @ inlineRem 14）。SettingsGroup 的 title 即本件
    return {
      text: this.props.text ?? 'Appearance',
      style: css({ display: 'block', margin: '22px 3.5px 7px', color: 'var(--text-3)', 'font-family': SANS, 'font-size': '14px', 'line-height': '18px', 'font-weight': 600 }),
    };
  }""",
)

C["SortHeader"] = dict(
    title="SortHeader", w=80, h=16,
    props={"label": {"editor": "text", "default": "Vol"},
           "direction": {"editor": "enum", "options": ["none", "asc", "desc"], "default": "none"},
           "size": {"editor": "enum", "options": ["xs", "sm"], "default": "sm"},
           "align": {"editor": "enum", "options": ["start", "end"], "default": "start"}},
    markup="""<button type="button" aria-pressed="{{ active }}" onClick="{{ cycle }}" style="{{ style }}"><span style="{{ textStyle }}">{{ label }}</span><dc-import name="MobileIcon" icon-name="{{ icon }}" size="{{ iconSize }}" color="{{ iconColor }}" hint-size="11px,11px"></dc-import></button>""",
    body="""  constructor(props) { super(props); this.state = {}; }
  renderVals() {
    // apps/mobile/src/ui/primitives/sort-header/SortHeader.tsx — 表头一格「列名 + 排序指示」，整格可点：
    // 当前排序列 = 列名 foreground + 升 / 降箭头；其余可排序列 = 列名 muted + 双向箭头 text-3。gap 3 · 字重 500；
    // xs = caption 11/14 · 箭头 10（行情列表密排表头）；sm = label 12/16 · 箭头 11。命中区上下补到 44（hitSlop，不撑视觉，SIGLA-1716）。
    // 排序规则归调用方；canvas 点击在 desc ↔ asc 间翻转，演示两态
    const dir = this.state.direction ?? this.props.direction ?? 'none';
    const active = dir === 'asc' || dir === 'desc';
    const xs = this.props.size === 'xs';
    return {
      label: this.props.label ?? 'Vol', active, iconSize: xs ? 10 : 11,
      icon: dir === 'asc' ? 'arrow-up' : dir === 'desc' ? 'arrow-down' : 'swap-vertical',
      iconColor: active ? 'var(--foreground)' : 'var(--text-3)',
      cycle: () => this.setState({ direction: dir === 'desc' ? 'asc' : 'desc' }),
      style: css({ display: 'inline-flex', 'align-items': 'center', gap: '3px', 'justify-content': this.props.align === 'end' ? 'flex-end' : 'flex-start', border: 'none', background: 'transparent', padding: 0, 'font-family': SANS }),
      textStyle: css({ color: active ? 'var(--foreground)' : 'var(--muted-foreground)', 'font-size': xs ? '11px' : '12px', 'line-height': xs ? '14px' : '16px', 'font-weight': 500, 'white-space': 'nowrap' }),
    };
  }""",
)

# ---------- 交易与操作件（SIGLA-1717）----------
# Coin / Stat / SignedText（trading 层）与 HoldButton（patterns 层）。都是内容层件，iOS 无对应系统件；几何取 src/ui 源码，
# 字号档读 typeRamp（同上），涨跌色走 toneClass 的 token（ADR-0139 / ADR-0185 决策 3）。数字一律 tabular-nums 或等宽 MONO。


def _read_coin_colors():
    # 币种品牌色不另抄：读 App 的 fixedColors.ts（coinBrand + coinFallback，ADR-0185 决策 6 的固定色源）
    src = (_REPO / "apps/mobile/src/ui/foundation/fixedColors.ts").read_text()
    body = re.search(r"coinBrand: \{(.*?)\}", src, re.S)
    fallback = re.search(r'coinFallback: "(#[0-9A-Fa-f]{6})"', src)
    assert body and fallback, "fixedColors.ts 的 coinBrand / coinFallback 格式变了"
    brand = dict(re.findall(r'(\w+): "(#[0-9A-Fa-f]{6})"', body.group(1)))
    assert brand, "coinBrand 为空"
    return brand, fallback.group(1)


def _read_balance_mask():
    # Hide balances 掩码字形不另抄：读 @sigla/trade-settings 的 BALANCE_MASK（两壳同源，ADR-0137）
    src = (_REPO / "packages/trade-settings/src/privacy/maskBalance.ts").read_text()
    m = re.search(r'export const BALANCE_MASK = "([^"]+)"', src)
    assert m, "maskBalance.ts 的 BALANCE_MASK 格式变了"
    return m.group(1)


COIN_BRAND, COIN_FALLBACK = _read_coin_colors()
BALANCE_MASK = _read_balance_mask()

C["Coin"] = dict(
    title="Coin", w=34, h=34,
    props={"sym": {"editor": "text", "default": "BTC"},
           "size": {"editor": "int", "default": 34, "min": 16, "max": 64},
           "logo": {"editor": "enum", "options": ["fallback", "loading"], "default": "fallback"}},
    markup="""<span role="img" aria-label="{{ sym }}" style="{{ disc }}"><sc-if value="{{ showLabel }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ text }}">{{ label }}</span></sc-if></span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/trading/coin/Coin.tsx — 资产圆形标识，直径默认 34。App 有 identity 时走 logo 清单取真图（远端位图 canvas 不画）；
    // logo=fallback = 无 identity / 未审核 / 加载失败：品牌色底（fixedColors.coinBrand，未收录走 coinFallback 灰）+ 白色粗体首字母（≥4 字符取前 2，
    // 字号 size×0.30，否则 size×0.36，字距 -2%）；logo=loading = 有 identity、logo 未就绪：fill-2 空圆（就绪后真图盖上来）
    const BRAND = """ + json.dumps(COIN_BRAND) + """;
    const sym = this.props.sym ?? 'BTC';
    const size = this.props.size ?? 34;
    const fallback = (this.props.logo ?? 'fallback') !== 'loading';
    const long = sym.length >= 4;
    const fs = size * (long ? 0.3 : 0.36);
    return {
      sym, label: long ? sym.slice(0, 2) : sym.slice(0, 1), showLabel: fallback,
      disc: css({ display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', 'flex-shrink': 0, overflow: 'hidden', width: size + 'px', height: size + 'px', 'border-radius': capsule(size) + 'px', background: fallback ? (BRAND[sym] ?? '""" + COIN_FALLBACK + """') : 'var(--fill-2)' }),
      // 头像字恒白（App 同写 text-white）：落在不随主题翻转的品牌色上，属数据色
      text: css({ color: '#ffffff', 'font-family': SANS, 'font-size': fs + 'px', 'line-height': 1, 'font-weight': 700, 'letter-spacing': (-0.02 * fs) + 'px', 'white-space': 'nowrap' }),
    };
  }""",
)

C["Stat"] = dict(
    title="Stat", w=160, h=34,
    props={"label": {"editor": "text", "default": "24h Vol"},
           "value": {"editor": "text", "default": "$12.4M"},
           "size": {"editor": "enum", "options": ["sm", "md", "lg", "xl", "2xl"], "default": "md"},
           "tone": {"editor": "enum", "options": ["default", "long", "short", "neutral"], "default": "default"},
           "mono": {"editor": "boolean", "default": False},
           "variant": {"editor": "enum", "options": ["plain", "card"], "default": "plain"},
           "align": {"editor": "enum", "options": ["start", "end"], "default": "start"},
           "underline": {"editor": "boolean", "default": False},
           "trailing": {"editor": "text", "default": ""},
           "trailingTone": {"editor": "enum", "options": ["neutral", "up", "down", "accent", "warning"], "default": "up"}},
    markup="""<div style="{{ wrap }}"><span style="{{ labelStyle }}">{{ label }}</span><span style="{{ valueRow }}"><span style="{{ valueStyle }}">{{ value }}</span><sc-if value="{{ hasTrailing }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileTag" label="{{ trailing }}" tone="{{ trailingTone }}" hint-size="36px,18px"></dc-import></sc-if></span></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/trading/stat/Stat.tsx — 统计格：标签在上（500）、数值在下（700，一行截断），一格只管一格，成组排布归调用方。
    // 尺寸档 标签 / 数值：sm caption·text-3 / label · md caption·text-3 / body（默认）· lg label·muted / title · xl label·muted / headline · 2xl label·muted / display（字距 -0.025em）；
    // 标签与数值间距 mt-0.5 1.75（xl mt-1.5 5.25）。tone 走 toneClass（不传 = 主文字色，neutral = text-3 弱化）；mono = 等宽粗体，否则比例字 + tabular-nums。
    // variant card = 自带 Card 面（bg-card · rad-card · pad row 14/12）；align end = 行尾右对齐的一格。trailing = 数值右侧附件（App 收 ReactNode，canvas 收一枚 Tag 的文案 + tone）
    const TONE = { default: 'var(--foreground)', long: 'var(--long)', short: 'var(--short)', neutral: 'var(--text-3)' };
    const RAMP = """ + json.dumps(TYPE_RAMP) + """;
    const SIZE = { sm: ['caption', 'var(--text-3)', 'label', 1.75], md: ['caption', 'var(--text-3)', 'body', 1.75], lg: ['label', 'var(--muted-foreground)', 'title', 1.75], xl: ['label', 'var(--muted-foreground)', 'headline', 5.25], '2xl': ['label', 'var(--muted-foreground)', 'display', 1.75] };
    const size = SIZE[this.props.size] ? this.props.size : 'md';
    const [labelRamp, labelColor, valueRamp, gap] = SIZE[size];
    const [lfs, llh] = RAMP[labelRamp];
    const [vfs, vlh] = RAMP[valueRamp];
    const card = this.props.variant === 'card';
    const trailing = this.props.trailing ?? '';
    const clip = { 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': 0 };
    return {
      label: this.props.label ?? '24h Vol', value: this.props.value ?? '$12.4M', trailing, hasTrailing: !!trailing, trailingTone: this.props.trailingTone ?? 'up',
      wrap: css({ display: 'flex', 'flex-direction': 'column', 'align-items': this.props.align === 'end' ? 'flex-end' : 'flex-start', 'box-sizing': 'border-box', 'min-width': 0, padding: card ? '12px 14px' : undefined, background: card ? 'var(--card)' : undefined, 'border-radius': card ? 'var(--rad-card)' : undefined, 'font-family': SANS }),
      labelStyle: css({ ...clip, 'max-width': '100%', color: labelColor, 'font-size': lfs + 'px', 'line-height': llh + 'px', 'font-weight': 500, 'text-decoration': this.props.underline ? 'underline' : undefined, 'text-underline-offset': this.props.underline ? '2px' : undefined }),
      valueRow: css({ display: 'flex', 'align-items': 'center', gap: '5.25px', 'margin-top': gap + 'px', 'max-width': '100%' }),
      valueStyle: css({ ...clip, 'flex-shrink': 1, color: TONE[this.props.tone ?? 'default'] ?? TONE.default, 'font-family': this.props.mono ? MONO : SANS, 'font-size': vfs + 'px', 'line-height': vlh + 'px', 'font-weight': 700, 'font-variant-numeric': 'tabular-nums', 'letter-spacing': size === '2xl' ? '-0.025em' : undefined }),
    };
  }""",
)

C["SignedText"] = dict(
    title="SignedText", w=100, h=18,
    props={"text": {"editor": "text", "default": "+$1,204.50"},
           "tone": {"editor": "enum", "options": ["long", "short", "neutral"], "default": "long"},
           "masked": {"editor": "boolean", "default": False},
           "size": {"editor": "enum", "options": ["sm", "md", "lg", "xl"], "default": "md"},
           "weight": {"editor": "enum", "options": ["regular", "semibold", "bold"], "default": "bold"},
           "mono": {"editor": "boolean", "default": False}},
    markup="""<span style="{{ style }}">{{ text }}</span>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/trading/signed-text/SignedText.tsx — 带方向的数（盈亏 / 涨跌 / 资金费 / 收益）：正 long · 负 short · 零 / 无数据 neutral（text-3），色走 toneClass。
    // 字号档 sm label · md body（默认）· lg title-lg · xl display-sm；字重 regular / semibold / bold（默认）；mono = 等宽，否则比例字 + tabular-nums。
    // masked = Hide balances（ADR-0137）：印掩码字形并去掉方向色，落主文字色（「藏起来了」与「没数据」不同色）；占位 — 不传 masked
    const TONE = { long: 'var(--long)', short: 'var(--short)', neutral: 'var(--text-3)' };
    const RAMP = """ + json.dumps(TYPE_RAMP) + """;
    const SIZE = { sm: 'label', md: 'body', lg: 'title-lg', xl: 'display-sm' };
    const WEIGHT = { regular: 400, semibold: 600, bold: 700 };
    const masked = !!this.props.masked;
    const [fs, lh] = RAMP[SIZE[this.props.size] ?? 'body'];
    return {
      text: masked ? '""" + BALANCE_MASK + """' : (this.props.text ?? '+$1,204.50'),
      style: css({ color: masked ? 'var(--foreground)' : (TONE[this.props.tone ?? 'long'] ?? TONE.long), 'font-family': this.props.mono ? MONO : SANS, 'font-size': fs + 'px', 'line-height': lh + 'px', 'font-weight': WEIGHT[this.props.weight ?? 'bold'] ?? 700, 'font-variant-numeric': 'tabular-nums', 'white-space': 'nowrap' }),
    };
  }""",
)

C["HoldButton"] = dict(
    title="HoldButton", w=370, h=51,
    props={"label": {"editor": "text", "default": "Hold to Market Close"},
           "variant": {"editor": "enum", "options": BUTTON_VARIANTS, "default": "down"},
           "size": {"editor": "enum", "options": ["small", "regular", "large"], "default": "large"},
           "full": {"editor": "boolean", "default": True},
           "progress": {"editor": "range", "default": 50, "min": 0, "max": 100, "step": 1},
           "disabled": {"editor": "boolean", "default": False},
           "loading": {"editor": "boolean", "default": False},
           "leftIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""},
           "rightIcon": {"editor": "enum", "options": [""] + list(ICONS), "default": ""}},
    markup="""<div style="{{ wrap }}"><dc-import name="MobileButton" label="{{ label }}" variant="{{ variant }}" size="{{ size }}" full="{{ full }}" disabled="{{ disabled }}" loading="{{ loading }}" left-icon="{{ leftIcon }}" right-icon="{{ rightIcon }}" hint-size="{{ hintSize }}"></dc-import><sc-if value="{{ showProgress }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ clip }}"><span style="{{ fill }}"></span></span></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/ui/patterns/hold-button/HoldButton.tsx — 长按确认：外观即 Button，按住期间叠一层 on-fill 25% 填充从左推进到满；无单击提交。
    // 计时口径归调用方（@sigla/trade-settings 的 useHoldToConfirm，与 web 共用），canvas 只画进度静帧：progress 0–100（App 收 0 → 1）。
    // loading 透传给 Button（转圈 + 按不动）并收起进度层。胶囊裁切只挂在进度层自己的裁剪窗上，外层不裁——外层一裁 Button 的 hitSlop
    // 就失效，small / regular 档命中区缩回视觉高（ADR-0203 决策 5 的 44，SIGLA-1717 同票改代码）
    const SIZE = """ + json.dumps(BUTTON_SIZES) + """;
    const size = SIZE[this.props.size] ? this.props.size : 'large';
    const h = SIZE[size][0];
    const full = this.props.full ?? true;
    const loading = !!this.props.loading;
    const p = Math.min(100, Math.max(0, this.props.progress ?? 50));
    return {
      label: this.props.label ?? 'Hold to Market Close', leftIcon: this.props.leftIcon ?? '', rightIcon: this.props.rightIcon ?? '', variant: this.props.variant ?? 'down', size, full, disabled: !!this.props.disabled, loading,
      hintSize: (full ? '100%' : '160px') + ',' + h + 'px', showProgress: !loading,
      wrap: css({ position: 'relative', display: full ? 'flex' : 'inline-flex', 'flex-direction': 'column', width: full ? '100%' : undefined }),
      clip: css({ position: 'absolute', inset: 0, overflow: 'hidden', 'border-radius': capsule(h) + 'px', 'pointer-events': 'none' }),
      fill: css({ position: 'absolute', top: 0, bottom: 0, left: 0, width: p + '%', background: 'color-mix(in oklch, var(--on-fill) 25%, transparent)' }),
    };
  }""",
)

C["MarketGroupCard"] = dict(
    title="MarketGroupCard", w=370, h=96,
    props={"state": {"editor": "enum", "options": ["active", "virtual", "archived"], "default": "active"},
           "kind": {"editor": "enum", "options": ["asset", "outcome"], "default": "asset"},
           "groupName": {"editor": "text", "default": "BTC"},
           "members": {"editor": "text", "default": "12,480 members"},
           "online": {"editor": "text", "default": "312 online"},
           "sender": {"editor": "text", "default": "kai"},
           "message": {"editor": "text", "default": "Funding flipped negative again. Shorts are paying now."},
           "time": {"editor": "text", "default": "2m"},
           "photo": {"editor": "boolean", "default": False},
           "blocked": {"editor": "boolean", "default": False},
           "joined": {"editor": "boolean", "default": False},
           "mentions": {"editor": "int", "default": 0, "min": 0, "max": 99},
           "guest": {"editor": "boolean", "default": False}},
    markup="""<div role="group" aria-label="{{ aria }}" style="{{ card }}"><div style="{{ head }}"><span aria-hidden="true" style="{{ avWrap }}"><sc-if value="{{ isAsset }}" hint-placeholder-val="{{ true }}"><dc-import name="MobileCoin" sym="{{ name }}" size="{{ avSize }}" hint-size="36px,36px"></dc-import></sc-if><sc-if value="{{ isOutcome }}" hint-placeholder-val="{{ false }}"><span style="{{ ocAv }}"><dc-import name="MobileIcon" icon-name="stats-chart-outline" size="{{ ocIcon }}" color="var(--foreground)" hint-size="18px,18px"></dc-import></span></sc-if><span style="{{ badge }}"><dc-import name="MobileIcon" icon-name="checkmark-circle" size="{{ badgeIcon }}" color="var(--info)" hint-size="14px,14px"></dc-import></span></span><sc-if value="{{ isVirtual }}" hint-placeholder-val="{{ false }}"><span style="{{ virtualText }}"><span style="{{ nameStyle }}">{{ groupName }}</span><span style="{{ virtualSuffix }}">&nbsp;group · No one yet</span></span></sc-if><sc-if value="{{ isLanded }}" hint-placeholder-val="{{ true }}"><span style="{{ col }}"><span style="{{ nameRow }}"><span style="{{ nameStyle }}">{{ name }}</span><sc-if value="{{ isArchived }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileTag" label="Archived" hint-size="58px,18px"></dc-import></sc-if></span><span style="{{ meta }}"><span>{{ members }}</span><sc-if value="{{ showOnline }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true">·</span><span style="{{ onlineDot }}"></span><span>{{ online }}</span></sc-if></span></span></sc-if><sc-if value="{{ hasMentions }}" hint-placeholder-val="{{ false }}"><span aria-label="{{ mentionsAria }}" style="{{ mentionPill }}">{{ mentionsLabel }}</span></sc-if><dc-import name="MobileButton" variant="{{ btnVariant }}" size="small" label="{{ btnLabel }}" hint-size="64px,28px"></dc-import></div><sc-if value="{{ showMessage }}" hint-placeholder-val="{{ true }}"><div style="{{ msgRow }}"><sc-if value="{{ blocked }}" hint-placeholder-val="{{ false }}"><dc-import name="MobileIcon" icon-name="ban-outline" size="14" color="var(--muted-foreground)" hint-size="14px,14px"></dc-import><span style="{{ msgText }}">Blocked user</span></sc-if><sc-if value="{{ notBlocked }}" hint-placeholder-val="{{ true }}"><span style="{{ msgText }}"><span style="{{ senderStyle }}">{{ sender }}: </span>{{ body }}</span></sc-if><span style="{{ timeStyle }}">{{ time }}</span></div></sc-if></div>""",
    body="""  renderVals() {
    // apps/mobile/src/screens/messages/group/MarketGroupCard.tsx — 市场群嵌入预览（ADR-0284 §1 §3 §7，SIGLA-2316）：交易屏（perp / spot / outcome）
    // 盘口 / 下单两列之下、outcome 详情屏 Your position 与 About 之间。整卡可点进群页（访客只读）；右侧主按钮 = 未加入 Join（未登录 Log in to join）/
    // 已加入 Open + @ 数（客户端用收件箱条目合成）/ 归档 Open（只读，不能加入）。state=virtual = 虚群一行邀请，不画消息行（§7）。
    // 头像按 SIGLA-2315 第 1 批裁决：自动群 = 币种图标（outcome = 图表方块）+ 官方角标。消息行 = 默认频道最新一条 + 相对时间（沉寂群照常显示，如 3d）；
    // 群名调节项叫 groupName（dc-import 的 name 是保留属性，传不进来）；纯图片消息只给 Photo 占位；我屏蔽的人折叠为 Blocked user（ADR-0281 §7）
    const p = this.props;
    const state = p.state ?? 'active';
    const virtual = state === 'virtual';
    const archived = state === 'archived';
    const joined = !!p.joined && !virtual;
    const mentions = joined ? Math.max(0, Number(p.mentions ?? 0) || 0) : 0;
    const outcome = (p.kind ?? 'asset') === 'outcome';
    const av = virtual ? 28 : 36;
    const blocked = !!p.blocked;
    const name = p.groupName || 'BTC';
    return {
      name, groupName: name, aria: name + ' group' + (archived ? ' · Archived' : '') + ' · Official',
      isAsset: !outcome, isOutcome: outcome, isVirtual: virtual, isLanded: !virtual, isArchived: archived,
      avSize: av, ocIcon: virtual ? 15 : 18, badgeIcon: virtual ? 12 : 14,
      members: p.members ?? '12,480 members', online: p.online ?? '312 online', showOnline: !archived,
      sender: p.sender ?? 'kai', body: p.photo ? 'Photo' : (p.message ?? 'Funding flipped negative again. Shorts are paying now.'), time: p.time ?? '2m',
      blocked, notBlocked: !blocked, showMessage: !virtual,
      hasMentions: mentions > 0, mentionsLabel: '@' + mentions, mentionsAria: mentions + ' mentions',
      btnVariant: joined || archived ? 'surface' : 'accent', btnLabel: joined || archived ? 'Open' : (p.guest ? 'Log in to join' : 'Join'),
      card: css({ display: 'flex', 'flex-direction': 'column', gap: virtual ? 0 : '10px', padding: virtual ? '10px 12px' : '12px', 'border-radius': '14px', background: 'var(--card)', color: 'var(--foreground)', 'font-family': SANS }),
      head: css({ display: 'flex', 'align-items': 'center', gap: '10px' }),
      avWrap: css({ position: 'relative', width: av + 'px', height: av + 'px', 'flex-shrink': 0 }),
      ocAv: css({ width: av + 'px', height: av + 'px', 'border-radius': '10px', background: 'var(--fill)', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      badge: css({ position: 'absolute', right: '-3px', bottom: '-3px', width: (virtual ? 15 : 17) + 'px', height: (virtual ? 15 : 17) + 'px', 'border-radius': '999px', background: 'var(--card)', display: 'flex', 'align-items': 'center', 'justify-content': 'center' }),
      col: css({ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', gap: '2px' }),
      nameRow: css({ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': 0 }),
      nameStyle: css({ 'font-size': '15px', 'line-height': '20px', 'font-weight': 700, overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }),
      virtualText: css({ flex: 1, 'min-width': 0, display: 'flex', 'white-space': 'nowrap', 'font-size': '15px', 'line-height': '20px' }),
      virtualSuffix: css({ 'flex-shrink': 0, color: 'var(--muted-foreground)' }),
      meta: css({ display: 'flex', 'align-items': 'center', gap: '5px', 'font-size': '12px', 'line-height': '16px', color: 'var(--muted-foreground)', 'white-space': 'nowrap' }),
      onlineDot: css({ width: '6px', height: '6px', 'border-radius': '999px', background: 'var(--long)' }),
      mentionPill: css({ 'flex-shrink': 0, padding: '1px 7px', 'border-radius': '999px', background: 'var(--info)', color: 'var(--on-fill)', 'font-size': '12px', 'line-height': '16px', 'font-weight': 700 }),
      msgRow: css({ display: 'flex', 'align-items': 'center', gap: '6px', 'padding-top': '10px', 'border-top': '1px solid var(--hair)' }),
      msgText: css({ flex: 1, 'min-width': 0, overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': '14px', 'line-height': '18px', color: 'var(--muted-foreground)' }),
      senderStyle: css({ color: 'var(--foreground)', 'font-weight': 600 }),
      timeStyle: css({ 'flex-shrink': 0, 'font-size': '12px', 'line-height': '16px', color: 'var(--text-3)' }),
    };
  }""",
)

C["AvatarTrigger"] = dict(
    title="AvatarTrigger", w=44, h=44,
    props={"state": {"editor": "enum", "options": ["authed", "pending", "guest"], "default": "authed"},
           "avatar": {"editor": "enum", "options": ["photo", "blockie"], "default": "photo"},
           "dot": {"editor": "boolean", "default": False},
           "account": {"editor": "text", "default": "Imported Account 1"}},
    markup="""<button type="button" aria-label="{{ aria }}" style="{{ hit }}"><sc-if value="{{ isPhoto }}" hint-placeholder-val="{{ true }}"><span aria-hidden="true" style="{{ photo }}"></span></sc-if><sc-if value="{{ isBlockie }}" hint-placeholder-val="{{ false }}"><svg viewBox="0 0 6 6" width="36" height="36" aria-hidden="true" shape-rendering="crispEdges" style="{{ blockie }}"><rect x="1" y="0" width="4" height="1" fill="#2b1a1a"></rect><rect x="0" y="1" width="1" height="2" fill="#2b1a1a"></rect><rect x="5" y="1" width="1" height="2" fill="#2b1a1a"></rect><rect x="1" y="2" width="1" height="1" fill="#2b1a1a"></rect><rect x="4" y="2" width="1" height="1" fill="#2b1a1a"></rect><rect x="2" y="3" width="2" height="1" fill="#2b1a1a"></rect><rect x="0" y="4" width="1" height="1" fill="#2b1a1a"></rect><rect x="5" y="4" width="1" height="1" fill="#2b1a1a"></rect><rect x="1" y="5" width="4" height="1" fill="#2b1a1a"></rect></svg></sc-if><sc-if value="{{ isGuest }}" hint-placeholder-val="{{ false }}"><span aria-hidden="true" style="{{ guest }}"><dc-import name="MobileIcon" icon-name="person.crop.circle.fill" size="36" color="var(--text-3)" hint-size="36px,36px"></dc-import></span></sc-if><sc-if value="{{ isPending }}" hint-placeholder-val="{{ false }}"><span aria-hidden="true" style="{{ skeleton }}"></span></sc-if><sc-if value="{{ showDot }}" hint-placeholder-val="{{ false }}"><span aria-hidden="true" style="{{ dotStyle }}"></span></sc-if></button>""",
    body="""  renderVals() {
    // 待实现（SIGLA-2351）：抽屉头像触发件，四个 tab 根页（Chats / Trade / Account / Search）顶栏左槽共用，点按 = 打开全局抽屉（ADR-0286 §4 §6）。
    // 读当前账户 / 未读通知 / 待签名请求，所以不进 apps/mobile/src/ui（NO_EXPORT），落 screens/ 下；原生栏里走 Header left + leftGlass=false（自带圆形外观，不套系统玻璃）。
    // 几何：头像 36（同现行 AccountSwitchChip），命中框 = 栏按钮视觉 44，与右槽玻璃圆同高同距边。头像源同 AccountSwitchChip：有资料头像用资料头像，否则 Blockie。
    // state：authed = 当前账户头像；pending = 身份读取中，与就绪态同尺寸的圆骨架（SIGLA-643 不跳版），仍可点开抽屉；guest = 未登录，系统匿名头像（person.crop.circle.fill），
    // 点按同样开抽屉（抽屉身份区换成登录 / 创建账户，ADR-0286 §7）——不再在栏里直接拉登录。
    // dot：只代表未读通知或待签名请求（ADR-0286 §4），会话未读不算（只挂 Chats tab 角标与列表行）；guest 永不带点。
    // 红点 = 状态色 --destructive 10px，外圈 2px --background 描边把它从头像上剥出来；位置贴头像右上（iOS 头像角标惯例）。
    // 读屏名（PRD 故事 55）：Open menu, current account <名>；带点时追加 new activity；guest = Open menu, not logged in；pending = Open menu
    const state = this.props.state ?? 'authed';
    const authed = state === 'authed';
    const photo = (this.props.avatar ?? 'photo') === 'photo';
    const dot = authed && !!this.props.dot;
    const account = this.props.account || 'Imported Account 1';
    const A = 36;
    const disc = { display: 'block', width: A + 'px', height: A + 'px', 'border-radius': capsule(A) + 'px' };
    return {
      aria: state === 'guest' ? 'Open menu, not logged in' : state === 'pending' ? 'Open menu' : 'Open menu, current account ' + account + (dot ? ', new activity' : ''),
      isPhoto: authed && photo, isBlockie: authed && !photo, isGuest: state === 'guest', isPending: state === 'pending', showDot: dot,
      hit: css({ position: 'relative', width: 'var(--ios-bar-button)', height: 'var(--ios-bar-button)', border: 'none', background: 'transparent', padding: 0, display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'flex-shrink': 0, cursor: 'pointer' }),
      photo: css(Object.assign({}, disc, { background: 'linear-gradient(135deg, #5b8def, #8e6bd8)' })),
      blockie: css(Object.assign({}, disc, { background: '#ef7f7a' })),
      guest: css({ display: 'flex', width: A + 'px', height: A + 'px' }),
      skeleton: css(Object.assign({}, disc, { background: 'var(--fill-2)' })),
      dotStyle: css({ position: 'absolute', top: '3px', right: '3px', width: '10px', height: '10px', 'border-radius': '999px', background: 'var(--destructive)', 'box-shadow': '0 0 0 2px var(--background)' }),
    };
  }""",
)

for name, c in C.items():
    html = HEAD.format(ios=json.dumps(IOS), ctl=json.dumps(CTL), title=c["title"], markup=c["markup"], props=props(c["props"], c["w"], c["h"]), contract=contract(name, c["props"]), body=c["body"])
    open(f"{OUT}/Mobile{name}.dc.html", "w", encoding="utf-8").write(html)
print(len(C), "components")
json.dump({n: [c["w"], c["h"], c["title"]] for n, c in C.items()}, open(f"{OUT}/../kit-index.json", "w"))
