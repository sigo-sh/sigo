# Sigla Design canvas 机制备忘

2026-10-25 搭 Mobile kit 与迁 56 屏时实测。Design 类型自带的完整格式说明在 canvas 的 `artifact-type/reference/format.md`（Artifact `read` 可取）。

## `.dc.html` 结构

- `<x-dc>` 里是标记模板：`{{ hole }}` 只能是 `renderVals()` 返回值的点路径，不能写表达式；控制流 `<sc-if value="{{ x }}">`、`<sc-for list="{{ xs }}" as="t">`。
- `<script type="text/x-dc" data-dc-script data-props='…'>`：单引号 JSON 声明调节项（`editor`: text / enum / boolean / int / range / color），`$preview` 是画布尺寸；`class Component extends DCLogic { renderVals() {…} }`，classic JS，无 import。
- 所有 UI 写在标记里，不用脚本建 DOM（`innerHTML` / `appendChild`）；无 `<iframe>`。inline `style="…"` 是属性面板能改的部分，`<helmet><style>` 只放 `body{margin:0}` 与字体 `<link>`。

## `<dc-import>`

- `<dc-import name="MobileX">` 挂同目录 `MobileX.dc.html`；属性 kebab → camel 成 props；`{{ }}` 可传布尔 / 对象 / 函数。
- **不传子内容**：标签里写的文字不会变成 children，组件只收 props（如 `label`）。Card / Sheet / SettingsGroup 这类包裹容器做不成组件，kit 示例板给标记样板。
- **`style` 不作用于槽位**：要 `flex: 1` 之类的布局，外面包一层 div。
- **`Sigla.EmptyState` 把 children 包进一个 `<p>`**：标题和说明两个 span 会挤成一行；外面包一层纵向 flex 的 span 再放两行（2026-11-12 SIGLA-2317，5 块板中招）。
- **`name` 是保留属性**（选组件用）；传图标名用 `icon-name` → `iconName`。
- 组件 `data-props` 的 `default` 只喂调节面板；`renderVals` 里必须自己写回退值（Callout 曾因回退成空串而无字）。
- 可链式引用（IconButton 内引 MobileIcon）；弹层把所在屏 `dc-import` 进来当背景，记得把 `theme` 传下去，否则背景屏不跟主题。
- 全局亮暗（2026-10-26 实测）：各 artboard 跑在同一个 `<canvas id>.frame.claudeusercontent.com` 源的 iframe 里（sandbox 含 allow-same-origin），共享 localStorage；`storage` 事件能跨 artboard 实时通知，但不回传写入方自己的文档，写完要在本文档补派 `new Event('storage')`。canvas 自带的 Theme 菜单是给 CDS 设计系统用的，管不到我们的 `data-theme`。
- Tweaks 面板保存时会把 `data-props` 改写成双引号 + `&quot;` 实体，`design:lint` 两种都认。

## 屏外壳

- 根：`position: relative; width: 402px; height: 874px; overflow: hidden`，内容区 `position: absolute; inset: 0; overflow-y: auto`。
- 底部 footer / TabBar 必须 `position: absolute` 贴底，否则会跑到顶部。
- 顶部 54px 是安全区，不画状态栏（`MobileHeader` 已含）。

## 看渲染

- 只用 Play 视图。编辑态的任何点击（板身、Tweaks、拖动）都会被自动保存成新版本；验完核 canvas version / `canvas.json` sha256 没变，变了就逐文件 diff 还原。
- 拿 play id（2026-11-12 实测）：页面菜单切到目标页 → 缩放菜单选 25%（选择器 `text="25%"`）→ 用 a11y ref 语义点目标板的 PLAY 标签 → 等 1–2 秒点「Play full screen」，URL 变成 `#play-<id>`。默认 3% 缩放下 PLAY 被上层元素挡住点不中；id 是不透明串，`#play-<文件名>` 打不开；编辑态按坐标盲点会被权限闸拦下。
- 有了 id 之后，新标签直接打开 `https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X#play-<id>`，一次进 Play，发布后复查同一块板走这条最快。
- 全画布主题开关（各页首排最右的 `*-kit-theme*` 小板）在跨域 iframe 里，a11y ref 失效：Play 打开它后按截图位置点 Light / Dark，截完切回原值。
- 固定事实（2026-11-12 SIGLA-2315 七轮实测）：
  - PLAY 是 aria-label 为 `Play prototype …` 的按钮，缩放菜单也用 a11y ref 点（坐标点会被权限闸拦）；回画布点 `Back to canvas`，`history.back()` 会跳出 claude.ai。
  - 远处的行先 `mouse.wheel` 平移画布，再找 PLAY。
  - 截图视口要算上 claude.ai 顶栏 84px：web 1440×984、mobile 402×958；新标签打开后等约 6.5 秒再截。
  - 主题开关板 play id `6679f1c64d65`（Messages 页）；1440 宽视口下 Dark ≈ (675,535)、Light ≈ (747,535)，换视口坐标就变，以截图里的选中态为准。设置跨标签保持。
  - 切主题后先截开关板确认选中态；切回原值后 reload 再确认一次（点回偶发不生效）。
- 给 `ego-browser-runner` 的 brief 抄上面几条，并写明「编辑态只许点页面菜单、缩放菜单、PLAY 标签和 mouse.wheel 平移」。
- 浏览器：ego-browser（已登录 claude.ai，走 `ego-browser-runner`）；报登录墙时用应用内置浏览器兜底。
- 批量看屏 / 看 Play 切不到的状态（弹窗、报错态，调节项在 Play 里切不了）：临时建一块 `web-tmp-<名>` / `mobile-tmp-<名>` 板，把多屏或多个带 props 的 `dc-import` 并排（可传 `theme`），Play 全屏点 Fit，视口 1000×2200 一次看 8 屏；看完删掉（`boards` / `order` 去掉，文件传 `null`）。`design:lint` 见到 `-tmp-` 板即红，残留发不出去。
- Play 菜单要先单击 PLAY、等 1–2 秒再点「Play full screen」；顶栏 Share 旁边是 Fill / Fit，别点错开分享框。

## 生成器

- `tooling/design-canvas/src/gen_kit.py <project 目录>`：重写全部 kit 组件（含 data-kit-contract 契约，见 design-edit 4），并在上一级写 `kit-index.json`（`{Name: [w, h, title]}`，排 `canvas.json` 时用）。
- `ICONS` 表在 `gen_kit.py` 里，`MobileIcon` 与各组件的图标下拉都从它来；加图标后所有带图标下拉的组件都会变，一起发布。

## Play 自查的坑（2026-10-27 实测）

- 内置浏览器面板隐藏时 Play 页按后台页节流：点击后状态已变但截图还是旧画面，等 2–3 秒再截，别误判成交互坏了。
- 同一标签里改 `#play-<id>` 不会重载 artboard，看到的可能是旧版本；发布后用新标签打开（`preview_start` 新开）。
- 先开标签再设视口（1440×900 等）；先设视口再加载偶发整页空白 / 缩成角落，重设一次 `desktop` 再设回即可。
- 半透明遮罩盖在 `dc-import` 进来的 `web-trade` 上时，Play 截图里看不出压暗（web-login、web-command 同病，原因未明）；同样的遮罩在 web-bot-routines 和 web-trade 自己的弹窗里正常。判遮罩以大佬肉眼为准。
- 拆整屏时用 node 跑 renderVals 对 `{{ }}` 做全量 key 校验（stub DCLogic / React / DOM），比在 Play 里逐个点更快发现漏 key。
