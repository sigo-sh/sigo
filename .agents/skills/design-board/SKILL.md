---
name: design-board
description: 出新画板或改 `docs/design/*.dc.html` 画板时使用：画板结构约定、状态矩阵（data-props）、复用共享组件、更新 manifest、`pnpm design:generate` 导出 spec.md、`pnpm design:render` 本地渲染状态 PNG 自查、发布到画布与同步 token 样式表、校准本地渲染。改 token 或组件库走 design-system，按画板实现界面走 coding-standards「设计稿优先」，交付前对照走 design-review。
---

# 画板：出画板与改画板

画板是 L3「画面」层的来源：仓库里的 `docs/design/<Board>.dc.html`，画布（Claude Design）的模板。仓库里有两样从它导出的东西：`pnpm design:generate` 生成并提交的 `docs/design/export/<Board>.spec.md`，以及 `pnpm design:render` 在本地无头渲染、不提交的每组状态 PNG。两样都不依赖画布，任何 agent 都能重建；画布只用来给大佬看和改。画板 × 状态 × 平台到代码的对应只记在 `docs/design/manifest.json`。

## 1. 定位

- 在 [设计稿索引](../../../docs/design/README.md) 和 manifest 里找现有画板；改画板就先读它的 `export/<Board>.spec.md`（状态表、共享组件、token、结构、文案），并 `pnpm design:render <Board>` 看现状。
- 读 [设计准则](../../../docs/design/principles.md) 和 [决策目录](../../../docs/design/decisions/README.md) 里相关的决策；README「共享组件与画板约定」记着各批画板的结构约定（浮层、设置页、居中卡片等），同类画板照它写。
- 产品层面的取舍（范围、流程、文案口径）问大佬；视觉取舍按准则和决策直接定。新的设计决策写成 `docs/design/decisions/NNNN-*.md`，在决策目录登记。

完成标准：能说出这张画板属于哪一组、复用哪些共享组件、有哪些状态。

## 2. 写画板源码

改仓库里的 `.dc.html`；在画布里改过的，先把源码同步回仓库再继续。结构约定：

- **登记**：`docs/design/canvas.json` 的 `boards.<文件>` 写 `title`、`w`、`h`、`x`、`y`。标题前缀决定分组：`基础规范`、`组件 ·`、`Desktop ·`、`Web ·`、`iOS ·`、`状态 ·`、`iPad ·`、`Android ·`、`品牌 ·`。桌面 1440 × 900，iPhone 390 × 844，照同组已有画板。
- **样式表**：`<head>` 引 `./support.js` 和 token 样式表的 `/_blob/…` 地址（Desktop / Web 用 sigo-desk.css，iOS / iPad 用 sigo-ios.css，Android 用 sigo-android.css，地址抄同组已迁移的画板）。根元素 `class="{{themeClass}}"`，脚本里按 `theme` 给 `sd-dark` / `sd-light`（iOS 是 `si-*`，Android 是 `sa-*`）。
- **颜色只用 token**：一律 `var(--<token>)`，名字查 [`tokens.md`](../../../docs/design-system/tokens.md)。缺 token 先按 `design-system` 加进 `packages/design-tokens`，再回来用。字面色值超出 `docs/design/literal-colors.baseline.json` 就报 error；清掉存量后跑 `pnpm design:baseline` 收紧，基线只减不加。「品牌 ·」分组画的是标识本身，配色是资产固定色，不受这条约束（决策 0042）。也不在画板 `<style>` 里重新定义 token 同名变量（`.t-dark{--fg:#FFF}`），它会盖掉生成样式表；超出 `docs/design/token-redefinitions.baseline.json` 就让 `tokens:check` 报错，清掉后跑 `pnpm tokens:baseline` 收紧。
- **状态矩阵**：`<script type="text/x-dc" data-dc-script data-props='…'>` 里，`theme`（`dark` / `light`）之外，每个可切换的状态写成 `enum` 或 `boolean` 属性，`$preview` 写画板尺寸。只有 enum / boolean 属性算状态轴，manifest 和 PNG 都按它们展开。
- **共享组件**：能用 `<dc-import name="<组件>" …>` 就用（DeskShell、PaneCard、ChatThread、RequestCard、DeskSettingsNav），属性用 kebab-case 传。`<dc-import>` 没有插槽，内容传不进组件，这种情况下在画板里写结构，别为一行外框抽组件。改了「组件 ·」画板的 props，同票跟进代码组件和它的 `.spec.md`（按 `design-system`），做不到就记 manifest 偏差。
- **结构可读**：用语义元素（`section`、`button`、`h1`…）和 `role` / `aria-label`，条件和列表用 `sc-if` / `sc-for`。`spec.md` 只收这些，纯布局 `div` 不进规格。图标用内联 SVG。

完成标准：`pnpm tokens:check` 不报这张画板引用了不存在的变量、不报新增的 token 重定义；`pnpm design:check` 的 `boards`、`literal-colors` 不报 error。

## 3. 更新 manifest 并导出

1. manifest 给画板每组状态 × 每个平台一条记录：`state` 写 data-props 取值（多个取值写 `a|b`），`target` 写路由或 `path#Export`，`fixture` 写实现截图来源（见下），`status` 写 `implemented` / `partial` / `not-started`，和代码不一致的写进 `deviations`，每条带 `ticket: "SIGO-<n>"`。偏差只记这里，票和规格引用条目。
   - `fixture` 是单个字符串，按前缀区分落点：`gallery:<GalleryId>`（Web Gallery 页，id 取自 `apps/web/src/gallery/catalog.ts`）、`mobile-gallery:<组件名>`（mobile Gallery 已登记的组件）、`e2e:<仓库相对 spec 路径>#<用例标题>`（标题必须原样出现在文件里）、`manual:<skill>`（只能真机 / 模拟器实测的，skill 名在 `.agents/skills/` 下）。
   - `implemented` / `partial` 必须写 `fixture`；`not-started` 不能写。一组状态取值（`a|b`）用一个 fixture 覆盖全部展开状态，Gallery 页里具体截哪一块由 `tooling/design/src/fixture-plan.ts` 的选择器决定，不在 manifest 里编码。
2. `pnpm design:generate`：重写 `export/<Board>.spec.md` 和 README 的画板索引、偏差两节。
3. `pnpm design:check`：要求 0 个 error。`render` 项会逐状态展开模板，脚本出错、`<dc-import>` 找不到、模板洞的名字拼错都在这里报。

完成标准：每组状态都有 manifest 记录，`design:check` 通过，`git diff` 里 spec.md 的变化和这次改动一一对应。

## 4. 本地渲染并看图

```sh
pnpm design:render <Board>                                  # spec.md「状态截图」表里的全部状态 × 主题
pnpm design:render <Board> --state <轴>=<值> --theme light   # 表外单个状态
```

PNG 落在 `docs/design/export/<Board>/`（gitignore），2×，尺寸取 `canvas.json` 的 `w × h`。逐张看：结构、文案、状态差异、深浅主题都对。渲染器只画首帧，菜单展开、拖拽悬停这类交互态要做成状态轴才看得到（也才能被实现方对照）。渲染原理和限制见 [`docs/design/export/README.md`](../../../docs/design/export/README.md)「状态截图」。

完成标准：这张画板每张 PNG 都看过，深浅主题无错位、无溢出、无未解析的 `{{…}}`。

## 5. 发布到画布

画布是大佬账号下的 claude.ai artifact（地址在设计稿 README），只有登录了大佬账号的内置浏览器能打开，所以这一步只有 Claude 桌面 app 能做；其他 agent 跳过并在报告里写「未发布到画布」。发布只是让大佬在画布里看和改，不影响仓库导出物。

- 发布会改大佬的画布，需要大佬先把会话切到允许发布的权限模式；agent 不自己切，也不替大佬批准权限提示。
- 做法（2026-11-27 实跑）：先用 Artifact 工具 `read` 画布（不带 paths 读一次最新版本；要比对时 `paths` 读 `project/<Board>.dc.html`，保存在 scratchpad 的画布文件夹）；把仓库版拷进该文件夹的 `project/`，再以画布 `url`、`root` = 该文件夹、`file_path` = 其中一张的绝对路径、`files` = 其余 `project/<Board>.dc.html` 发布。删画板：`files` 里该路径写 `null`，并从 `project/canvas.json` 的 `boards` 和 `order` 去掉后一起发。
- 画布上的画板若与仓库不同，先比对：和仓库某个历史提交一字不差就是没人手改，可直接用仓库版覆盖；否则先把画布改动同步回仓库。
- **同步 token 样式表**：`pnpm tokens:generate` 改了 `sigo-desk.css` / `sigo-ios.css` / `sigo-android.css` 时，用 Artifact 工具以画布 `url` 加 `asset: true`、`file_paths` 上传变了的样式表（仓库内路径，一次调用），拿回 `/_blob/…` 地址，替换所有画板 `<head>` 里的旧地址，仓库里的 `.dc.html` 同步改；再更新 `docs/design/canvas-stylesheets.json`：`uploaded` 写上传那份文件的哈希（`pnpm design:check --verbose` 的 `canvas-stylesheets` 提示里的「当前」值），`blob` 写新地址；最后 `pnpm design:generate`。本地渲染按这份记录把 `/_blob/…` 换回仓库样式表，所以地址没登记时 `design:render` 直接报错。

完成标准：内置浏览器打开画布，这张画板按新源码渲染，深浅主题都对。

## 6. 校准本地渲染（改渲染器或画板用了新写法时）

本地渲染以画布为准。改了 `tooling/design/src/render.ts`，或画板第一次用某种模板写法时，拿画布导出图对一次：

1. 画布里选中画板、设好状态，下载按钮选「PNG 2×」，得到 `~/Downloads/<画板标题>@2x.png`；全库默认状态一次对完就选「All artboards（.png in a .zip）」，压缩包里按画板标题命名，2×（文件名是 UTF-8，`unzip` 会乱码，用 Python `zipfile` 解，按 `canvas.json` 的 `title` 对回画板）。下载会弹权限框，要大佬点 Save；agent 不替大佬点。
2. `pnpm design:render <Board> --state … --theme … --out .scratch/calibrate`。
3. `node .agents/skills/design-review/side-by-side.mjs --impl <画布导出.png> --board .scratch/calibrate/<Board>/<文件> --out .scratch/calibrate/<Board>.compare.png`，看差异栏。字体边缘的细线可以接受；成块差异是渲染器的缺陷，修 `render.ts`，加单测。
4. 对过的画板和状态追加进 `docs/design/export/README.md`「和画布的一致性」。

## 收尾

- `pnpm check` 通过。
- 画板对应的界面要实现时，交给 `coding-standards`「设计稿优先」；实现后按 `design-review` 对照。
