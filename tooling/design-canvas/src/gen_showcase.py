"""Mobile kit 示例页（每组深浅各一个 artboard，并排），展示组件变体；容器 / 弹层件（Card / SettingsGroup / Sheet / Menu …）出组件样例（SIGLA-1715）；状态件进 States 板、结构件进 Display 板（SIGLA-1716）；
交易件（Coin / Stat / SignedText）进 Trading 板、HoldButton 进 Actions 板（SIGLA-1717）。"""
import json
import sys

OUT = sys.argv[1]

PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mobile kit · {title}{suffix}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="ds/berth/tokens.css">
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;display=swap">
<style>body{{margin:0}}</style>
</helmet>
<div data-theme="{{{{ theme }}}}"{surface} style="width: 402px; height: {h}px; box-sizing: border-box; overflow: hidden; padding: 24px 16px; display: flex; flex-direction: column; gap: 18px; background: var(--background); color: var(--foreground); font-family: &quot;Hanken Grotesk&quot;, system-ui, sans-serif">
<h1 style="margin: 0; font-size: 20px; line-height: 26px; font-weight: 700">{title}</h1>
{body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"theme":{{"editor":"enum","options":["{theme}"],"default":"{theme}"}},"$preview":{{"width":402,"height":{h}}}}}'>
// 容器件的结构化内容样例（dc-import 不传子内容，见 gen_kit.py 容器段）
const SAMPLES = {samples};
class Component extends DCLogic {{
  renderVals() {{ return {{ theme: this.props.theme ?? '{theme}', yes: true, no: false, ...SAMPLES }}; }}
}}
</script>
</body>
</html>
"""


def section(label, inner, direction="column"):
    flex = "flex-direction: column; gap: 8px" if direction == "column" else "flex-wrap: wrap; align-items: center; gap: 8px"
    return (f'<section style="display: flex; flex-direction: column; gap: 8px">'
            f'<h2 style="margin: 0; font-size: 12px; line-height: 16px; font-weight: 600; color: var(--text-3)">{label}</h2>'
            f'<div style="display: flex; {flex}">{inner}</div></section>')


def imp(name, size_hint, **attrs):
    # 第二参不叫 hint：ErrorCard 有同名 prop
    a = " ".join(f'{k.replace("_", "-")}="{v}"' for k, v in attrs.items())
    return f'<dc-import name="Mobile{name}" {a} hint-size="{size_hint}"></dc-import>'


PAGES = {}

PAGES["mobile-kit-actions"] = ("Actions", 1280, "\n".join([
    section("Button · variant (regular)", "".join([
        imp("Button", "80px,34.33px", variant="accent", size="regular", label="Accent"),
        imp("Button", "80px,34.33px", variant="surface", size="regular", label="Surface"),
        imp("Button", "80px,34.33px", variant="danger", size="regular", label="Danger"),
        imp("Button", "60px,34.33px", variant="ghost", size="regular", label="Ghost"),
        imp("Button", "40px,34.33px", variant="link", size="regular", label="Link")]), "row"),
    section("Button · size small 28 / regular 34.33 / large 50.33（iOS controlSize，胶囊）", "".join([
        imp("Button", "60px,28px", size="small", label="small"),
        imp("Button", "80px,34.33px", size="regular", label="regular"),
        imp("Button", "80px,50.33px", size="large", label="large")]), "row"),
    section("Button · up / down（下单，带副标题）", '<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">'
            + imp("Button", "100%,50.33px", variant="up", size="large", full="{{ yes }}", label="Buy / Long", sub="≈ 0.0195 BTC")
            + imp("Button", "100%,50.33px", variant="down", size="large", full="{{ yes }}", label="Sell / Short", sub="≈ 0.0195 BTC") + "</div>"),
    section("Button · disabled / loading（在途：转圈 + 按不动，保持变体本色）", "".join([
        imp("Button", "90px,34.33px", size="regular", disabled="{{ yes }}", label="Disabled"),
        imp("Button", "110px,34.33px", size="regular", loading="{{ yes }}", label="Saving…")]), "row"),
    section("Button · leftIcon / rightIcon（图标随变体前景色，尺寸 12 / 16 / 18）", "".join([
        imp("Button", "100px,34.33px", variant="surface", size="regular", left_icon="stop", label="Stop"),
        imp("Button", "110px,34.33px", variant="accent", size="regular", right_icon="chevron-forward", label="Continue"),
        imp("Button", "110px,50.33px", variant="surface", size="large", left_icon="stop", label="Stop")]), "row"),
    section("IconButton · muted / strong / active / badge", "".join([
        imp("IconButton", "40px,40px", icon="ellipsis-horizontal", tone="muted", label="More"),
        imp("IconButton", "40px,40px", icon="arrow-back", tone="strong", label="Back"),
        imp("IconButton", "40px,40px", icon="settings-outline", tone="active", label="Settings"),
        imp("IconButton", "40px,40px", icon="notifications-outline", tone="strong", badge="{{ yes }}", label="Notifications")]), "row"),
    section("CardButton · md（填满）/ sm", '<div style="display: flex; gap: 8px">'
            + '<div style="flex: 1; min-width: 0">' + imp("CardButton", "100%,34.33px", label="Deposit") + "</div>" + '<div style="flex: 1; min-width: 0">' + imp("CardButton", "100%,34.33px", label="Withdraw") + "</div>"
            + '<div style="flex: 1; min-width: 0">' + imp("CardButton", "100%,34.33px", label="Close", tone="short") + "</div>" + "</div>"
            + '<div style="display: flex; gap: 8px">' + imp("CardButton", "80px,34.33px", size="sm", label="Close All") + "</div>"),
    section("HoldButton · progress 0 / 50 / 100（按住填满才提交，防误触：批量平仓这类不可逆大动作；on-fill 25% 从左推进）", "".join([
        imp("HoldButton", "100%,50.33px", progress="0"),
        imp("HoldButton", "100%,50.33px", progress="50"),
        imp("HoldButton", "100%,50.33px", variant="accent", progress="100", label="Hold to confirm")])),
    section("HoldButton · disabled / loading（提交在途：进度层收起）", "".join([
        imp("HoldButton", "100%,50.33px", disabled="{{ yes }}", progress="0", label="Hold to confirm"),
        imp("HoldButton", "100%,50.33px", loading="{{ yes }}", label="Closing…")])),
    section("BottomActionBar · split / stack + note（屏底吸附，hairline 顶边 + home indicator 34 + 12）", '<div style="margin: 0 -16px; display: flex; flex-direction: column; gap: 12px">'
            + imp("BottomActionBar", "100%,107px")
            + imp("BottomActionBar", "100%,170px", variant="stack", note="Account limit reached", actions="{{ stackActions }}") + "</div>"),
]))

PAGES["mobile-kit-inputs"] = ("Inputs", 850, "\n".join([
    section("Field · md 52 / sm 46 / ticket 48 / auth 56", "".join([
        imp("Field", "100%,52px", label="Price", value="102,438.5", unit="USDC"),
        imp("Field", "100%,46px", size="sm", label="Size", value=""),
        imp("Field", "100%,48px", size="ticket", label="Qty", value="2000", unit="USDC"),
        imp("Field", "100%,56px", size="auth", label="Email", value="", mono="{{ no }}")])),
    section("SearchField", imp("SearchField", "100%,44px", placeholder="Search markets")),
    section("TextareaField · box / grouped（HIG 分组：全大写页眉 + card 底 + 字数计收进卡内 + 注释）", imp("TextareaField", "100%,150px")
            + '<div data-surface="grouped" style="background: var(--background); margin: 0 -16px; padding: 0 16px 16px">' + imp("TextareaField", "100%,190px", variant="grouped", label="Instructions", placeholder="Summarize my positions every morning.", footer="Runs on the schedule you pick below.") + "</div>"),
    section("Segmented · normal / small", imp("Segmented", "100%,32px", items="Cross,Isolated", selected="Cross")
            + imp("Segmented", "100%,32px", items="1h,4h,1D,1W", selected="4h", small="{{ yes }}")),
    section("SideToggle · 默认 / disabled（提交在途锁住方向，视觉不变）", imp("SideToggle", "100%,40px", side="buy") + imp("SideToggle", "100%,40px", side="sell", disabled="{{ yes }}")),
    section("PercentSlider · 0 / 50 long", imp("PercentSlider", "100%,47px", value="0") + imp("PercentSlider", "100%,47px", value="50", tone="long")),
    section("Toggle · Checkbox", "".join([
        imp("Toggle", "63px,28px", on="{{ yes }}", label="On"),
        imp("Toggle", "63px,28px", on="{{ no }}", label="Off"),
        imp("Checkbox", "110px,18px", label="Reduce only"),
        imp("Checkbox", "90px,14px", size="sm", checked="{{ yes }}", label="TP / SL")]), "row"),
]))

PAGES["mobile-kit-navigation"] = ("Navigation", 1100, "\n".join([
    section("Header · inline（含 54px 安全区；iOS 27 满宽 54 玻璃栏，栏按钮视觉 44 玻璃圆距边 16，返回只留字形）", '<div style="margin: 0 -16px">' + imp("Header", "100%,108px", title="Preferences") + "</div>"),
    section("Header · large（tab 根屏原生大标题，栏高 106，滚动折叠回 inline；同侧两个按钮共用一只 102×44 胶囊）", '<div style="margin: 0 -16px">' + imp("Header", "100%,160px", title="Bot", back="{{ no }}", large="{{ yes }}", left_icon="person-circle-outline", right_icon="add", right_icon2="ellipsis-horizontal") + "</div>"),
    section("SheetHeader · plain / 表单导航栏（xmark 玻璃圆 · checkmark prominent）", '<div style="margin: 0 -16px">' + imp("SheetHeader", "100%,52px", title="Close position")
            + imp("SheetHeader", "100%,52px", title="New bot", cancel="Cancel", done="Done") + imp("SheetHeader", "100%,52px", title="New bot", cancel="Cancel", done="Done", done_disabled="{{ yes }}") + "</div>"),
    section("BackButton · GlassIconButton glass / prominent / disabled（iOS 26+ 系统字形玻璃圆，视觉 44）", "".join([
        imp("BackButton", "44px,44px"),
        imp("GlassIconButton", "44px,44px", icon="close", label="Cancel"),
        imp("GlassIconButton", "44px,44px", icon="checkmark", variant="prominent", label="Done"),
        imp("GlassIconButton", "44px,44px", icon="checkmark", variant="prominent", disabled="{{ yes }}", label="Done")]), "row"),
    section("LineTabs · md / sm", imp("LineTabs", "100%,40px") + imp("LineTabs", "100%,30px", size="sm", items="Open Orders,TWAP,Trade History", selected="TWAP")),
    section("PillTabs · sm / md fill / overflow（末尾「更多」档；当前值落在二级选单时就地显示并选中）/ scrollable（放不下横滚）", imp("PillTabs", "100%,27px") + imp("PillTabs", "100%,29px", size="md", fill="{{ yes }}", items="Perp,Spot,Outcome", selected="Perp")
            + imp("PillTabs", "100%,29px", size="md", mono="{{ yes }}", items="1m,5m,15m,1h", selected="1h", overflow="More")
            + imp("PillTabs", "100%,29px", size="md", mono="{{ yes }}", items="1m,5m,15m,1h", selected="4h", overflow="More")
            + imp("PillTabs", "180px,27px", scrollable="{{ yes }}", items="All,Favorites,Gainers,Losers,Perps,Spot", selected="All")),
    section("TabBar（iOS 27：360×62 玻璃底板 · 选中胶囊 98×54；图标为 App 自定义描边）", '<div style="margin: 0 -16px">' + imp("TabBar", "100%,62px", active="Trade") + "</div>"),
]))

PAGES["mobile-kit-display"] = ("Display", 1400, "\n".join([
    section("Tag · neutral / up / down / accent / warning", "".join([
        imp("Tag", "40px,18px", label="Perps"), imp("Tag", "40px,18px", label="Long", tone="up"),
        imp("Tag", "40px,18px", label="Short", tone="down"), imp("Tag", "40px,18px", label="20×", tone="accent"),
        imp("Tag", "50px,18px", label="Due", tone="warning")]), "row"),
    section("Chip · off / on / suggestion（聊天起手提示）· ChangeBadge", "".join([
        imp("Chip", "90px,27px", label="All markets"), imp("Chip", "70px,27px", label="Perps", on="{{ yes }}", dropdown="{{ no }}"),
        imp("Chip", "190px,38px", variant="suggestion", label="Summarize my positions"),
        imp("ChangeBadge", "74px,23px", value="+2.41%"), imp("ChangeBadge", "74px,23px", value="-1.42%", tone="short")]), "row"),
    section("Card · pad lg（默认）/ selected · pad row / disabled（可点卡降透明度）——内容走 blocks；plain 屏上 card 是灰内容面板", imp("Card", "100%,110px")
            + imp("Card", "100%,64px", pad="row", selected="{{ yes }}", blocks="{{ cardRow }}")
            + imp("Card", "100%,64px", pad="row", disabled="{{ yes }}", blocks="{{ cardRow }}")),
    section("SettingsGroup · title / caption + footer（Card radius grouped：iOS 分区圆角 26）——grouped 屏（根 data-surface=grouped）灰底白卡",
            '<div data-surface="grouped" style="background: var(--background); margin: 0 -16px; padding: 0 16px 16px">' + imp("SettingsGroup", "100%,200px")
            + '<div style="height: 16px"></div>' + imp("SettingsGroup", "100%,110px", title="", caption="Today", footer="Each day allows 30 web searches.", rows="{{ usageRows }}") + "</div>"),
    section("Callout · warning / short / center + alert + footer", imp("Callout", "100%,52px") + imp("Callout", "100%,36px", tone="short", title="", body="Insufficient margin")
            + imp("Callout", "100%,60px", tone="info", title="", body="Prices may differ from the exchange.", align="center", alert="{{ yes }}", footer="Technical details: HTTP 503")),
    section("SectionTitle（偏好页组标题：句首大写 14 / 600 text-3，上 22 下 7）", '<div style="margin-top: -22px">' + imp("SectionTitle", "100%,47px", text="Notifications") + "</div>"),
    section("Divider · horizontal / vertical（1px hair，竖线默认撑满父容器）", imp("Divider", "100%,1px")
            + '<div style="display: flex; align-items: center; gap: 12px; height: 20px; font-size: 12px; color: var(--muted-foreground)"><span>Cross</span>'
            + imp("Divider", "1px,12px", orientation="vertical", length="12") + "<span>20×</span>" + imp("Divider", "1px,12px", orientation="vertical", length="12") + "<span>One-way</span></div>"),
    section("SortHeader · 表头（Name 未排序 · Vol 降序 · 24h 升序；xs caption 密排 / sm label；数值列 align end；点击翻转方向，命中区上下补到 44）",
            '<div style="display: flex; align-items: center; gap: 12px"><div style="flex: 1">' + imp("SortHeader", "60px,14px", label="Name", size="xs")
            + '</div><div style="width: 80px; display: flex; justify-content: flex-end">' + imp("SortHeader", "60px,14px", label="Vol", size="xs", direction="desc", align="end")
            + '</div><div style="width: 64px; display: flex; justify-content: flex-end">' + imp("SortHeader", "50px,14px", label="24h", size="xs", direction="asc", align="end") + "</div></div>"
            + '<div style="display: flex; align-items: center; gap: 12px"><div style="flex: 1">' + imp("SortHeader", "60px,16px", label="Asset")
            + '</div><div style="width: 80px; display: flex; justify-content: flex-end">' + imp("SortHeader", "50px,16px", label="APY", direction="desc", align="end") + "</div></div>"),
]))

# sheet 是 402×874 整屏覆盖层组件：示例板裁一截看（medium 贴底裁、large 贴顶裁），背后垫 card 面当背景屏
def crop(inner, h, anchor="bottom"):
    return (f'<div style="position: relative; height: {h}px; margin: 0 -16px; overflow: hidden; background: var(--card)">'
            f'<div style="position: absolute; left: 0; {anchor}: 0; width: 402px; height: 874px">{inner}</div></div>')


PAGES["mobile-kit-sheet"] = ("Sheet", 1700, "\n".join([
    section("Sheet · medium（iOS 27 部分高度档）：scrim · 左右底缩进 8 · 圆角 上 38 / 下 54（与屏幕同心）· Liquid Glass 底、无自绘阴影（material=solid = iOS < 26 的 background 实色 + elevation-modal）· 把手 60×4 · 内容走 blocks", crop(imp("Sheet", "402px,874px"), 480)),
    section("Sheet · medium · material=solid（iOS < 26：background 实色 + elevation-modal）· back（多段 sheet 回上一段）· surface=grouped（ADR-0195）", crop(imp("Sheet", "402px,874px", material="solid", back="{{ yes }}", surface="grouped", title="Email"), 480)),
    section("Sheet · large（iOS 27 满高档）：顶到安全区 · 贴边 · 上圆角 38、底部无圆角 · 不透明 background + elevation-modal · 表单导航栏形态", crop(imp("Sheet", "402px,874px", detent="large", title="New bot", cancel="Cancel", done="Done", blocks="{{ formBlocks }}"), 480, "top")),
]))

PAGES["mobile-kit-overlays"] = ("Menus", 2040, "\n".join([
    section("Menu · 选择型 pull-down（iOS 原生 UIMenu；实测宽 250 · 行 42 · 外圆角 34 · 条目 17 · 勾 --primary 在前）· 收起态", '<div style="display: flex; gap: 12px; align-items: flex-start">'
            + imp("Menu", "250px,228px") + imp("Menu", "80px,32px", open="{{ no }}", label="All") + "</div>"),
    section("ContextMenu · 长按浮起预览 + 动作列表（destructive 红字，字形在前）· 背后压暗模糊", '<div style="margin: 0 -16px">' + imp("ContextMenu", "402px,420px") + "</div>"),
    section("ChoiceSheet · 单选（说明句 + 选中勾 + headerRight + footer）/ 动作列表（value 留空，Menu / ContextMenu 的 Android 退化）", crop(imp("ChoiceSheet", "402px,874px", header_right="Reset", footer="Applies to new orders only."), 420)
            + crop(imp("ChoiceSheet", "402px,874px", title="Morning Brief", value="", options="{{ actionOptions }}"), 330)),
    section("InfoSheet · 说明 + Done（触屏 Tooltip 等价物）", crop(imp("InfoSheet", "402px,874px"), 300)),
]))

CHAT_CARD = """<div style="padding: 14px; border-radius: 22px; background: var(--card); display: flex; flex-direction: column; gap: 10px">
<span style="font-size: 15px; font-weight: 700">Set up this routine?</span>
<span style="font-size: 14px; color: var(--muted-foreground)">Check my HYPE position every 15 minutes.</span>
<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">""" + imp("Button", "100%,34.33px", variant="surface", size="regular", full="{{ yes }}", label="Decline") + imp("Button", "100%,34.33px", variant="accent", size="regular", full="{{ yes }}", label="Set up") + """</div>
</div>"""

PAGES["mobile-kit-chat"] = ("Chat", 960, "\n".join([
    section("ChatBubble · bot（「# 」开头 = 粗体小标题）/ user", imp("ChatBubble", "100%,120px", text="# Overnight markets&#10;Moves were small; ZEC led gains and NEAR fell most.")
            + imp("ChatBubble", "100%,44px", role="user", text="Warn me if it gets tight.")),
    section("ChatAssetCard · short / long（工具结果，气泡外全宽）", imp("ChatAssetCard", "100%,56px")
            + imp("ChatAssetCard", "100%,56px", badge="B", badge_color="#f7931a", title="BTC · Long", sub="Size 0.002", value="+3.20 USD (+4.1%)", tone="long")),
    section("ChatCard（容器样板：bg-card · 圆角 22 · pad 14，承载需用户操作的工具结果）", CHAT_CARD),
    section("ChatComposer · 默认 / busy（Stop 带 stop 图标）", '<div style="margin: 0 -16px; display: flex; flex-direction: column; gap: 8px">'
            + imp("ChatComposer", "100%,102px", placeholder="Message Morning Brief")
            + imp("ChatComposer", "100%,102px", busy="{{ yes }}") + "</div>"),
]))

# States 板排在最后：新板追加在 kit 页首排末尾，不挪既有板的位置
# 骨架样例：照一行持仓的就绪版式逐块排（币标圆 + 两行字 + 右侧数值），骨架承诺版式而不是万能灰条
SKELETON_ROW = ('<div style="display: flex; align-items: center; gap: 10.5px; padding: 10.5px 0">' + imp("Skeleton", "28px,28px", width="28px", height="28", radius="full")
                + '<div style="flex: 1; display: flex; flex-direction: column; gap: 3.5px">' + imp("Skeleton", "96px,18px", width="96px", match_text="body")
                + imp("Skeleton", "64px,16px", width="64px", match_text="label") + "</div>" + imp("Skeleton", "72px,18px", width="72px", match_text="body") + "</div>")


def box(inner, h=None):
    # 区块示意框：card 面承载（StatePanel / LoadingPanel 本身不画底色，底面归父容器）。
    # 定高框 = fill 档的父容器：dc-import 槽位不吃高度（style 不作用于槽位），由框自己纵向居中来示意「撑满并垂直居中」
    height = f"height: {h}px; display: flex; flex-direction: column; justify-content: center; " if h else ""
    return f'<div style="{height}border-radius: var(--rad-card); background: var(--card); overflow: hidden">{inner}</div>'


PAGES["mobile-kit-states"] = ("States", 2040, "\n".join([
    section("Spinner · accent（页 / 区块 / sheet 加载）/ neutral（次要在途）——系统 ActivityIndicator 20pt，canvas 画静帧", "".join([
        imp("Spinner", "20px,20px"), imp("Spinner", "20px,20px", tone="neutral")]), "row"),
    section("LoadingPanel · 区块内 / 带说明 / fill（版式未定时占位；版式确定改用 Skeleton）", '<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px">'
            + box(imp("LoadingPanel", "100%,90px")) + box(imp("LoadingPanel", "100%,106px", label="Preparing wallet…")) + "</div>"
            + box(imp("LoadingPanel", "100%,36px", fill="{{ yes }}", label="Loading vault…"), 120)),
    section("Skeleton · 照就绪行逐块排（fill-2 半透明，matchText 取字号档行高）· 尺寸 / 圆角无默认", box('<div style="padding: 0 14px">' + SKELETON_ROW + SKELETON_ROW + SKELETON_ROW + "</div>")
            + imp("Skeleton", "370px,58px", width="370px", height="58", radius="card")),
    section("StatePanel · md 空态 / sm 区块紧凑 / short + retry / retrying", box(imp("StatePanel", "100%,88px"))
            + box(imp("StatePanel", "100%,58px", size="sm", message="No funding payments in this range"))
            + box(imp("StatePanel", "100%,139px", tone="short", message="Could not load positions", retry="{{ yes }}"))
            + box(imp("StatePanel", "100%,139px", tone="short", message="Could not load positions", retry="{{ yes }}", retrying="{{ yes }}"))),
    section("StatePanel · fill + title（整屏级读失败，撑满父容器垂直居中）", box(imp("StatePanel", "100%,220px", fill="{{ yes }}", title="Vault unavailable", message="We could not load this vault. Check your connection and try again.", retry="{{ yes }}"), 220)),
    section("ErrorCard · plain（列表内容位）/ card + hint（自带卡片面）/ retrying——失败不能印成空", box(imp("ErrorCard", "100%,154px"))
            + imp("ErrorCard", "100%,170px", variant="card", message="Could not load account summary", hint="Check your connection and try again.")
            + box(imp("ErrorCard", "100%,154px", retrying="{{ yes }}"))),
]))

# 交易件：照代码 Gallery 的几组用法排（Coin 尺寸 / 兜底，SignedText 档位 / 遮罩，Stat 五档 / 统计条 / 2×2 格子 / 行尾 / 等宽占位）。
# Stat 成组排布归调用方：外包 div 给 flex: 1（style 不作用于槽位）；Card 容器是手搭样板（bg-card · rad-card · pad lg 16）
def card(inner, gap=14, row=False):
    flex = "flex-direction: row; gap: 7px" if row else f"flex-direction: column; gap: {gap}px"
    return f'<div style="display: flex; {flex}; padding: 16px; border-radius: var(--rad-card); background: var(--card)">{inner}</div>'


def cell(inner):
    return f'<div style="flex: 1; min-width: 0">{inner}</div>'


COINS = ["BTC", "ETH", "HYPE", "SOL", "PURR", "UNKNOWN"]

PAGES["mobile-kit-trading"] = ("Trading", 1480, "\n".join([
    section("Coin · 兜底头像（品牌色 + 首字母，≥4 字符取前 2；未收录币种灰）", "".join(imp("Coin", "34px,34px", sym=c) for c in COINS), "row"),
    section("Coin · size 20 / 28 / 34（默认）/ 44 · logo 加载中（fill-2 空圆；就绪后 App 盖真图，canvas 不画远端位图）", "".join(
        [imp("Coin", f"{n}px,{n}px", sym="BTC", size=str(n)) for n in (20, 28, 34, 44)] + [imp("Coin", "34px,34px", sym="ETH", logo="loading")]), "row"),
    section("SignedText · long / short / neutral（色走 toneClass token）", "".join([
        imp("SignedText", "90px,18px", text="+$1,204.50"), imp("SignedText", "80px,18px", tone="short", text="-$318.07"),
        imp("SignedText", "60px,18px", tone="neutral", text="$0.00")]), "row"),
    section("SignedText · size xl / lg / md / sm · mono · weight", card("".join([
        imp("SignedText", "160px,30px", size="xl", text="+$12,480.20"),
        imp("SignedText", "100px,23px", size="lg", mono="{{ yes }}", text="+$842.10"),
        imp("SignedText", "80px,18px", mono="{{ yes }}", tone="short", text="-$31.62"),
        imp("SignedText", "60px,16px", size="sm", mono="{{ yes }}", weight="semibold", tone="short", text="-4.21%"),
        imp("SignedText", "60px,16px", size="sm", mono="{{ yes }}", weight="regular", text="+12.80%")]), gap=7)),
    section("SignedText · masked（Hide balances：掩码 + 主文字色）· 占位 —（neutral，不遮）", card(
        imp("SignedText", "60px,18px", masked="{{ yes }}", text="+$1,204.50") + imp("SignedText", "20px,18px", tone="neutral", text="—"), gap=7)),
    section("Stat · size sm / md（默认）/ lg / xl / 2xl", card("".join([
        imp("Stat", "160px,30px", size="sm", label="sm · Entry price", value="81,520.0"),
        imp("Stat", "200px,34px", label="md · 24h Vol", value="$12.4M"),
        imp("Stat", "160px,39px", size="lg", label="lg · TVL", value="$1.25M"),
        imp("Stat", "200px,48px", size="xl", label="xl · Rewards Earned", value="$1,284.50", mono="{{ yes }}"),
        imp("Stat", "300px,54px", size="2xl", label="2xl · Total Value Locked", value="$412,860,123", mono="{{ yes }}")]))),
    section("Stat · md 统计条（卡片里一排，调用方 flex-1）", card("".join(cell(imp("Stat", "100%,34px", label=l, value=v)) for l, v in
        [("Volume", "$2.1M"), ("Liquidity", "$480K"), ("Ends", "Dec 31"), ("Comments", "1,024")]), row=True)),
    section("Stat · lg + variant card 2×2 · tone · trailing Tag", '<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px">' + "".join([
        imp("Stat", "100%,63px", variant="card", size="lg", label="TVL", value="$1.25M"),
        imp("Stat", "100%,63px", variant="card", size="lg", label="Past Month Return", value="12.50%", tone="long", trailing="APR"),
        imp("Stat", "100%,63px", variant="card", size="lg", label="Your Deposits", value="$40.00"),
        imp("Stat", "100%,63px", variant="card", size="lg", label="All-time Earned", value="-$12.00", tone="short")]) + "</div>"),
    section("Stat · align end（行尾右对齐）· mono 占位 — / 遮罩", card('<div style="display: flex; align-items: center; justify-content: space-between">'
        + imp("Stat", "80px,34px", label="Position", value="BTC") + imp("Stat", "100px,34px", align="end", label="Size", value="0.0213 BTC") + "</div>")
        + card("".join(cell(imp("Stat", "100%,34px", mono="{{ yes }}", label=l, value=v)) for l, v in
               [("Shares", "120.5"), ("Avg", "62.0¢"), ("Current", "—"), ("Value", "••••••")]), row=True)),
]))

SAMPLES = {
    "stackActions": [{"label": "Add account", "variant": "surface", "disabled": True}],
    "cardRow": [{"type": "row", "label": "Main account", "value": "0x9893…41c2", "chevron": True}],
    "usageRows": [{"label": "Web searches", "value": "26 left", "control": "none"}],
    "formBlocks": [{"type": "field", "label": "Name", "value": "Morning Brief", "mono": False},
                   {"type": "callout", "tone": "info", "title": "", "body": "The bot runs on your agent wallet; orders still need your confirmation."}],
    "actionOptions": [{"value": "rename", "label": "Rename"}, {"value": "duplicate", "label": "Duplicate"}, {"value": "delete", "label": "Delete", "tone": "short"}],
}
SAMPLES_JS = json.dumps(SAMPLES, ensure_ascii=False)

# 示例板的屏型（ADR-0195）：缺省 plain；Chat 板放在 chat 屏型里，与 Bot 聊天屏同底
SURFACE = {"mobile-kit-chat": ' data-surface="chat"'}

# 每张示例板出深浅两份（ADR-0203 决策 11 补充 / SIGLA-1714）：深色 `<名>.dc.html`、浅色孪生 `<名>-light.dc.html`。
# 孪生板是完整副本而不是 dc-import 深色板的薄包装——票面按文件 sha256 钉稿（ADR-0191），薄包装的 sha 不随内容变。
# 主题固定（不走 auto，调节项也只留本板主题）：示例板的用途就是深浅对照，换主题会让钉住的 sha 名实不符。
THEMES = [("", "mobile-dark", "Dark"), ("-light", "mobile-light", "Light")]
GAP_X, ORIGIN_Y = 80, 0
W = 402

index = {}
for i, (fn, (title, h, body)) in enumerate(PAGES.items()):
    for j, (tail, theme, label) in enumerate(THEMES):
        name = f"{fn}{tail}.dc.html"
        open(f"{OUT}/{name}", "w", encoding="utf-8").write(PAGE.format(
            title=title, suffix=f" · {label}", h=h, body=body, theme=theme, surface=SURFACE.get(fn, ""), samples=SAMPLES_JS))
        # canvas 布局：同组深浅相邻并排，组间同样 80 间距；排 canvas.json 的 kit 页首排时照抄
        index[name] = {"x": (i * len(THEMES) + j) * (W + GAP_X), "y": ORIGIN_Y, "w": W, "h": h,
                       "title": f"Mobile kit · {title} · {label}", "page": "kit", "is_interactive": True}

json.dump(index, open(f"{OUT}/../showcase-index.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(list(index))
