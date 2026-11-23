---
name: design-edit
description: 改 Sigla Design canvas 上的设计稿——改屏、新建屏 / 弹层、改 Mobile kit 组件、调 canvas 布局。大佬说「改设计稿」「改这屏」「画个新屏」「kit 加个组件」，或选中 canvas 上的 artboard 让你改时用。只能在 Claude 会话里做（依赖 Artifact 工具）；改完接 design-pull。照稿写代码不走这里，走 docs/agents/issue-tracker.md「设计稿交接与读取」。
---

# design-edit

活稿只在 canvas 上：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X（Sigla Design，唯一一个，ADR-0191）。仓库 `design/` 是只读镜像（ADR-0194），**永不手改**；改完在 canvas 上发布，再 `design-pull` 回仓库。

canvas 机制的坑（dc-import、Play、footer 定位、批量看屏）见 [`references/canvas-mechanics.md`](references/canvas-mechanics.md)，动手前读一遍。

## 1. 定位要改的 artboard

按顺序，命中即停：

1. **viewer 上下文**：canvas 开在大佬的侧边栏时，消息里会带 `artifact-view-context`（`page` / `visibleArtboards` / `selectedArtboards` / `selected`）。「改这个」「这屏」= `selectedArtboards`，没选中就看 `visibleArtboards`，多于一个就问。
2. **名字**：大佬报了名字或页面 + 屏名 → 查 `design/project/canvas.json` 的 `pages`（id ↔ 名称）与 `boards`（每块的 `title` / `page`）。
3. **描述**：只描述了内容 → `grep` `design/project/*.dc.html`，列出候选**先确认**，不自己挑。

镜像可能比 canvas 旧，定位只用来找文件名；内容一律以第 2 步读到的活稿为准。

## 2. 备工作目录

```sh
ROOT=<scratchpad>/canvas            # 每次改稿一个干净目录，不放仓库里
rm -rf "$ROOT" && mkdir -p "$ROOT" && cp -R design/project "$ROOT/"
```

再用 Artifact `{action:"read", url:<canvas>, paths:[要改的文件…]}` 读活稿（改布局时连 `project/canvas.json` 一起读）。**不传 `out_dir`**：落到默认 scratchpad 目录不弹确认；结果写明保存目录 `<SAVED>`，再 `cp "<SAVED>/project/<文件>" "$ROOT/project/"` 把**要改的文件**换成活稿。整份镜像打底是为了第 4 步 lint 能解析 `dc-import` 和链接。

## 3. 改

**屏 / 弹层**：直接改 `$ROOT/project/<artboard>.dc.html`。新屏从同功能区一张相近的屏复制外壳再改内容。

**Mobile kit 组件**（`Mobile<Name>.dc.html`、`mobile-kit-*.dc.html` 示例板）：**不手改文件**，改生成器再生成：

```sh
# 组件：tooling/design-canvas/src/gen_kit.py；示例板：src/gen_showcase.py
pnpm --filter @sigla/design-canvas kit "$ROOT/project"
pnpm --filter @sigla/design-canvas showcase "$ROOT/project"
```

新增 kit 组件时，在 `gen_showcase.py` 的对应示例板里也加上它的各个状态：kit 板没有 Play 入口，验收看多态全靠示例板。组件对应 `apps/mobile/src/ui` 的同名原语，尺寸档 / 圆角 / 配色先读那边的源码再改，文件头注释保留源码路径。生成器会重写全部 kit 文件（含契约标签），发布时只带内容真变了的（与 `design/project/` 比对）。`tooling/design-canvas/legacy-screens/` 是迁移期的屏生成器，**已退役，不要跑**（会覆盖 canvas 上的手改）。

**规矩**（ADR-0191 / 0193，`pnpm design:lint` 拦得住的标 ⛔）：

- ⛔ 文件名：`mobile-<屏>.dc.html`、弹层 `mobile-<屏>-sheet-<名>.dc.html`、`web-<屏>.dc.html`、kit `Mobile<Name>.dc.html`；小写连字符，一屏一个文件。
- 一屏一文件的判据（Design 类型 `format.md`）：一个路由 / 一屏 = 一个 artboard，屏间用 `<a href>` 串；同一屏的状态（亮暗、空态、弹窗开关）是 `data-props` 调节项，不另开文件，要并排看某个状态时才加只 `dc-import` + 传 props 的薄包装板。例外：几屏之间**必须**共享 state 才演示得了的流程（官方原话「a flow that must share state across screens is ONE artboard」）才合成一个 artboard，用 state 切屏；跨屏共用件抽 `dc-import` 组件，别用整屏切 `page` 的 dc-import 冒充多块板。
- ⛔ mobile 屏：`$preview` 402×874；根元素 `data-theme="{{ theme }}"`；`data-props` 声明 `theme`（`auto` / `mobile-dark` / `mobile-light`，默认 `auto`）。
- mobile 屏的脚本带 `siglaTheme` 辅助函数 + `storage` 监听，`renderVals` 里 `theme: siglaTheme(this)`：`auto` 读全画布主题开关（各功能区页第一排最右的 `mobile-kit-theme-<页>` 小板，写同源 localStorage `sigla-design-theme`），未设时暗色。新屏从相近屏复制外壳会一并带上；不要在 Tweaks 里把单屏钉成亮/暗再发布，那会让它脱离全局开关。
- ⛔ `<dc-import name="MobileX">` 与 `<a href="mobile-x.dc.html">` 必须指向存在的文件；图标名必须在 `MobileIcon` 的 `ICONS` 里（新图标先加进 `gen_kit.py` 的 `ICONS`）。
- ⛔ 保留 head 里的 `<script src="./support.js"></script>` 与 `data-dc-script` 块。
- 共用部件一律 `dc-import` kit，不在屏里手搓同形件；kit 没有的跨屏部件先加进 kit。页面级布局（盘口、表单、持仓卡）留在屏里。
- ⛔ 颜色 / 圆角 / 字号只用设计系统 token（`var(--primary)`、`var(--fill-2)`、`var(--rad-*)`），`ds/berth/tokens.css` 里没有的名字 lint 拦；写死 hex 只留给币种色、头像这类数据色（lint 会告警）。
- ⛔ web 屏整体性（ADR-0223 决策 8）：禁写死 hex（二维码 / 第三方品牌标这类 artwork 包进 `<svg data-artwork>`）；字号不写 `font-size` 声明，走 `type-caption` … `type-display-lg` 样式类或 `Sigla.*` 组件；圆角只准 `var(--radius-control|container|surface|full)` 四档，嵌套块同心 `calc(var(--radius-container) - 3px)`，菜单行 `var(--radius-overlay-item)`。全部 web 屏一律 error，无清单（SIGLA-1860）。
- ⛔ 不在 canvas 上改 `ds/berth/` 下的 token（`tokens.css` / `tokens.json`）：缺 token 或要调值，先改 `packages/design-tokens`，生成后发布到 canvas 再 pull（ADR-0184 Addendum）。canvas 上手改的值被 pull 进镜像后 `pnpm tokens:check` 会红。
- ⛔ 面分层（ADR-0195）：grouped 屏（设置、账户、表单）根元素在 `data-theme` 旁写 `data-surface="grouped"`，`--background` / `--card` 随之变成灰底白卡；plain 屏缺省不写。sheet 面板（`role="dialog"`）写 `data-level="elevated"` 并带 `box-shadow: var(--elevation-modal)`；浮出菜单同样 `data-level="elevated"`，底用不透明的 `var(--card)`。控件填充（输入框、chip、segmented 轨）用半透明 `var(--fill)` / `var(--fill-2)` / `var(--fill-3)`，别拿它们当浮层底色。
- 屏间跳转用 `<a href>` 覆盖层串起来（kit 组件内是 `<button>`，会吞外层点击）；只能从深链 / 门后进入的屏，入口写进 `title`（「Referrals · 入口：/join 深链」）。
- 文案、数字写字面标记，画布上可直接改；调节项（`data-props`）只放设计杠杆（主题、状态开关），不放文案。
- web 屏：`expand: "fill"` 的流式页面，根不写死 px 宽。桌面最小窗口 1280×800（ADR-0199），**有意不做手机宽度适配**——Design 类型通用规则要求 PAGE 在手机宽度可用，本仓库 web 屏按 ADR 豁免，别去「修」响应式。
- ⛔ web 屏主题：`data-props` 的 `theme` 为 `auto` / `web-dark` / `web-light`、默认 `auto`；脚本带 `siglaWebTheme` 辅助函数 + `storage` 监听（`auto` 读同一个 `sigla-design-theme`，Desktop 页首排最右的 `web-kit-theme` 开关板与左栏账户菜单 Theme 都写它）。从相近 web 屏复制外壳会一并带上。
- ⛔ 不挂全局键盘监听（`document` / `window` 的 keydown，Design 类型禁止，会和画布编辑器抢键）：⌘K / ⌘J 之类只画成文字标注，入口做成可点的 `<a href>`；面板内的 ↑↓ / ↵ / Esc 挂在元素自己的 `onKeyDown` 上。
- 可点的东西用 `<button>` / `<a href>`，不在 div / span 上挂 `onClick`、`role`（Tab 跳不到；lint 告警计数，存量逐步还）；纯图标按钮带 `aria-label`。
- 板间跳转：左栏、命令面板等跨屏入口一律 `<a href>`；宿主屏要页内处理时（交易页的停靠面板、存取款弹窗）由组件回调 `preventDefault` 接管，没传回调就按 href 跳板。
- 内容对齐现行 App：改已上线屏前先看现行实现（`apps/mobile/src` 源码，必要时 `verify-mobile` 截图）；稿与 App 不一致且没被要求改，报给大佬，不静默择一。

**新增 artboard** 还要改 `$ROOT/project/canvas.json`：`boards` 加条目（`x`/`y`/`w`/`h`、`title`、`page`、`is_interactive: true`），`order` 加路径。放进所属功能区页的 mobile 行（web 在上），同行间距 80px、行间 120px；新行起始 y 用 `pnpm design:rows <page> <活稿 canvas.json>` 算。删 artboard：`boards` 与 `order` 都去掉，发布时该文件传 `null`。

## 4. 校验

```sh
pnpm design:lint "$ROOT/project"
pnpm design:kit-contract "$ROOT/project"   # 改了 Mobile kit 才跑：契约 ⇄ src/ui props 对账
```

红了先修，不带红发布。

**Mobile kit 契约（ADR-0228 决策 6）**：每张 `Mobile<Name>.dc.html` 带 `<script type="application/json" data-kit-contract>`，由 `gen_kit.py` 的 `contract()` 从各组件的 `data-props` 自动生成（不手写进 `design/`）：`{"export": "<src/ui 导出名>"|null, "props": {prop: [取值…] | "boolean" | "IconName"}}`。`scripts/design-kit-contract.mjs`（`design:check` 内含）用 TypeScript compiler API 读 `src/ui/index.ts` 导出的 props 联合类型比对：

- **代码有、kit 无 → 红**（稿漏了）：给 kit 加该 prop / 取值，或 kit 调节项名与代码不同时在 `gen_kit.py` 的 `KIT_PROP_AS` 登记映射。暂时补不上的登记进 `scripts/design-kit-contract.baseline.json`（棘轮：补齐后必须删条目，否则红；「不新增条目」靠 review 把关，脚本不拦——新增条目要在票面写明原因）。a11y / 键盘类非视觉 prop 在脚本的 `NON_VISUAL`。只比对字面量联合与 boolean 的 prop；字符串 / 数字 / 回调 / ReactNode 没有取值集可比，不进契约。
- **kit 有、代码无 → 不红**，输出「代码待跟进」清单，就是 iOS 27 对齐 backlog；板在 `src/ui` 没有导出的写进 `gen_kit.py` 的 `NO_EXPORT`。

## 4b. 视觉对账（kit 改版 / 原语实现票的验收证据）

契约只管 props，外观靠真 iOS 渲染：`src/ui` 的 `*.gallery.tsx` 在 **iOS 27 runtime** 的模拟器上截图（流程见 `verify-mobile` skill「Gallery 视觉对账」），与 canvas 上对应 kit 板（Play 视图）并排比对，截图路径贴进票面。判官是 iOS 27；机器上没有 iOS 27 runtime（`xcrun simctl list runtimes`）时必须如实标注用的是哪个版本——iOS 26.5 的玻璃件有渲染噪声，不能当 iOS 27 的证据。

## 5. 发布到 canvas

一次 Artifact 调用，只带改了的文件：

```
{ url:<canvas>, root:"$ROOT",
  file_path:"$ROOT/project/<第一个改动文件>",
  files:{ "project/<其余改动>":"project/<其余改动>", … } }
```

- 要覆盖的**每个文件**都得在本会话 `read` 过——包括生成器重写的 kit 板，不只是你手改的屏；否则发布被拒「haven't viewed the latest version」，`list` 救不回来。发布前对没读过的改动文件补一次 `read paths:[…]`。
- `canvas.json` 只在布局变了时带，且发布前**重新 read 一次**，只改自己的键。
- 被拒（有人刚在 canvas 上改过）：按拒绝信息重读点名的文件，把改动重做在新版本上再发；连续三次被拒，停下来告诉大佬。
- 自查渲染：大佬要求或改动大时做，走 Play 视图（见 references），不在编辑态点画布。

## 6. 收尾

跑 `design-pull`（拉取 → `pnpm design:lock` → 单独 commit `chore(design): pull canvas <version>`）。改 kit 生成器的，`tooling/design-canvas/` 的改动另起一个 commit。要交接实现的稿，按 `docs/agents/issue-tracker.md` 钉票。

## 不要

- 不要改 `design/` 下的文件，也不要把生成器输出目录指向它。
- 不要跑 `legacy-screens/` 的屏生成器。
- 不要另建 canvas，不要发 `type_url`、`capabilities`、`contract`。
- 不要拿 tag `design-legacy-final` 的旧原型当起点。
