---
name: design-board
description: 出新画板或改 `docs/design/*.dc.html` 画板时使用：画板结构约定、状态矩阵（data-props）、复用共享组件、更新 manifest、`pnpm design:generate` 导出 spec.md、发布到画布并截状态 PNG、同步 token 样式表。改 token 或组件库走 design-system，按画板实现界面走 coding-standards「设计稿优先」，交付前对照走 design-review。
---

# 画板：出画板与改画板

画板是 L3「画面」层的来源：仓库里的 `docs/design/<Board>.dc.html`。它离开画布不渲染，所以每次改完都要导出两样给仓库和 agent 读的东西：`pnpm design:generate` 生成的 `docs/design/export/<Board>.spec.md`，以及在画布里截的每组状态 PNG。画板 × 状态 × 平台到代码的对应只记在 `docs/design/manifest.json`。

## 1. 定位

- 在 [设计稿索引](../../../docs/design/README.md) 和 manifest 里找现有画板；改画板就先读它的 `export/<Board>.spec.md`（状态表、共享组件、token、结构、文案）和已有 PNG。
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
3. `pnpm design:check`：要求 0 个 error。PNG 缺失或过期此时是 warning（pending），下一步补。

完成标准：每组状态都有 manifest 记录，`design:check` 通过，`git diff` 里 spec.md 的变化和这次改动一一对应。

## 4. 发布到画布

画布是大佬账号下的 claude.ai artifact（地址在设计稿 README），只有登录了大佬账号的内置浏览器能打开。改动发布到画布后才能渲染和截图。

- 发布会改大佬的画布，需要大佬先把会话切到允许发布的权限模式；agent 不自己切，也不替大佬批准权限提示。没切时停在这里请大佬切，或把这张画板的 PNG 记为 pending 交付。
- 做法（2026-11-27 实跑）：先用 Artifact 工具 `read` 画布（`paths` 读要改的 `project/<Board>.dc.html`，保存在 scratchpad 的画布文件夹）；把仓库版拷进该文件夹的 `project/`，再以画布 `url`、`root` = 该文件夹、`file_path` = 其中一张的绝对路径、`files` = 其余 `project/<Board>.dc.html` 发布。删画板：`files` 里该路径写 `null`，并从 `project/canvas.json` 的 `boards` 和 `order` 去掉后一起发。
- **同步 token 样式表**：`pnpm tokens:generate` 改了 `sigo-desk.css` / `sigo-ios.css` / `sigo-android.css` 时，用 Artifact 工具以画布 `url` 加 `asset: true`、`file_paths` 上传变了的样式表（仓库内路径，一次调用），拿回 `/_blob/…` 地址，用拿到的新地址替换所有画板 `<head>` 里的旧 `/_blob/…`，仓库里的 `.dc.html` 同步改；再更新 `docs/design/canvas-stylesheets.json`：该样式表的 `uploaded` 写上传那份文件的哈希（`pnpm design:check --verbose` 的 `canvas-stylesheets` 提示里的「当前」值），`blob` 写新地址；最后 `pnpm design:generate`。记录没跟上时 `design:check` 一直报 pending。画布上的画板若与仓库不同，先比对：和仓库某个历史提交一字不差就是没人手改，可直接用仓库版覆盖；否则先把画布改动同步回仓库。

完成标准：内置浏览器打开画布，这张画板按新源码渲染，深浅主题都对。

## 5. 截状态 PNG

目录、文件名、尺寸和每组状态的算法以 [`docs/design/export/README.md`](../../../docs/design/export/README.md)「状态截图」为准，应截哪些以 `spec.md` 的「状态截图」表为准。

1. `pnpm design:check --verbose` 列出这张画板待截和过期的图。
2. 在内置浏览器里逐行设属性、截画板框（只截画板，不截画布 UI），尺寸 = `canvas.json` 的 `w × h`，设备像素比 2，存到 `docs/design/export/<Board>/<状态>.<主题>.png`。
   「从内置浏览器把画板框存成文件」还没实跑过。首次实跑时确认一种能稳定得到画板框原尺寸 PNG 的办法（画布自带的导出、浏览器工具截图落盘，或请大佬在画布里导出到指定文件名），写回本步骤。确认之前不要拿缩放过或带画布 UI 的截图充数。
3. `pnpm design:shots <Board>` 登记 `shots.json`。
4. `pnpm design:check --strict`，这张画板不再有提示。

完成标准：`--strict` 对这张画板无提示，PNG 与 `shots.json` 一起提交；截不了时报告里逐张列出 pending 的文件名和缺什么。

## 收尾

- `pnpm check` 通过。
- 画板对应的界面要实现时，交给 `coding-standards`「设计稿优先」；实现后按 `design-review` 对照。
