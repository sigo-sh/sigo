---
name: design-system
description: 改 Sigo 的设计 token 或 web / mobile 组件库（`apps/*/src/ui`）时使用：改值或新增 token、新增或修改组件的结构 / 状态 / props / token 引用、写组件规格、登记 Gallery、更新 Gallery 截图基线或 axe 存量。画板（`.dc.html`）走 design-board，界面交付前的对照走 design-review。
---

# 设计系统：token 与组件

token 和组件是 L1、L2 两层的唯一来源：值只在 `packages/design-tokens` 的 TS 里写，组件只在 `apps/{web,mobile}/src/ui` 里写，其余（`theme.css`、mobile 主题、画板样式表、`tokens.md`、DTCG、Gallery 基线）都由它们生成或截出。目录说明见 [`docs/design-system/README.md`](../../../docs/design-system/README.md)，命名规则见 `packages/design-tokens/src/semantic.ts` 顶部注释。

改动落在哪一支就走哪一支；同一次改动碰到两支就都走。每支的完成标准写在末尾，最后统一过「收尾」。

## 改 token

1. 先读 [`tokens.md`](../../../docs/design-system/tokens.md) 找现成的 token，按用途选名；确实缺才新增。名字 = 类前缀 + 用途：`surface-*` 承载面、`fg` / `fg-*` 文字与图标（画在某填充上写 `fg-on-<填充>`）、`line` / `line-*` 边线与焦点环、`fill-*` 控件底与遮罩，角色色族 `accent`、`status-*`、`danger`、`tile-n`。
2. 改 `packages/design-tokens/src`：语义色在 `semantic.ts` 填满 6 档（web / ios / android × dark / light），某档确实没有就写 `absent(原因)`；前景 `fg*` 要声明承载面，对比度检查会逐档算。圆角、间距、字号、阴影在 `rules.ts`，动效在 `motion.ts`。
3. `pnpm tokens:generate`：一次重写 `theme.css`、mobile `*.generated.*`、画板样式表 `docs/design/sigo-desk.css` / `sigo-ios.css`、`tokens.md`、`tokens.dtcg.json`。这些文件不手改。
4. `pnpm tokens:check && pnpm vitest run --project design-tokens`。新 token 没人引用会报悬空：先接进壳、组件或画板；确需预留，在 `src/catalog.ts` 的 `RETAINED_TOKENS` 写原因。基础规范把 token 标成废弃时，在 `DEPRECATED_WEB_TOKENS` 登记替代 token 和依据，再跑 `pnpm tokens:baseline` 记下存量；改掉存量引用后同样跑它收紧。`tokens.test.ts` 钉了一批取自画板的值（如卡片方案 token 取 MainCards），改这些值时同步改期望值，并在提交说明里写新值的来源（画板或决策）。
5. 画板样式表变了：画布里的画板还在用旧的 `/_blob/` 样式表，画板 PNG 会和新值不符。按 design-board「同步 token 样式表」把新样式表交给大佬上传；在那之前截的画板 PNG 不提交。
6. 跑 Gallery 回归（见「Gallery 与截图基线」）。改值必然让引用它的组件截图变红；逐张看差异图，确认变化只出现在预期组件上，再更新基线。只被壳或画板引用、组件库没用到的 token，Gallery 不会变，它的视觉验证落在 `design-review` 的对照上。

完成标准：`pnpm tokens:check` 绿；Gallery 里变化的页面与这次改的 token 的引用方一一对得上，基线已更新；画板样式表变了时，报告写明「待大佬上传样式表」。

## 新增或修改组件

1. 先查 [`inventory.md`](../../../docs/design-system/inventory.md) 和组件库入口（`apps/web/src/ui/index.ts`、`apps/mobile/src/ui/index.ts`），能扩展现有组件就扩展。对应画板共享组件（「组件 ·」开头的画板）时，代码组件与画板同名、同 props；对不齐的记 manifest 偏差。
2. 写组件：
   - web：放 `apps/web/src/ui/<component>.tsx`（多文件用同名目录加 `index.ts`），组合件放 `patterns/`。样式只用 token 派生的 Tailwind utility（`bg-surface-card`、`rounded-control`、`text-body`、`p-panel-p`）。从 `ui/index.ts` 具名导出，只导类型时写 `import type`。可访问语义用现成件：按钮用 `Button`、表单控件显式 `label` / `aria-*`、错误提示用 `Alert`。适用的原生控件直接替换，壳里不留第二份手写样式。
   - mobile：放 `apps/mobile/src/ui/<foundation|primitives|patterns|infra>/<component>/`，用 NativeWind className 消费 token，imperative 侧用 `useThemeColors()`。从 `apps/mobile/src/ui/index.ts` 具名导出，壳内只从 `./ui` 导入。
3. 写规格：组件旁边按[模板](../../../docs/design-system/component-spec-template.md)写 `<component>.spec.md`；改结构、状态、token 或 props 时同一个提交改规格。有画板时 front matter 写 `board:`，「状态」和「Props 对应」与画板 `data-props` 一致（`design:check` 的 `component-specs` 会核）。
4. 进 Gallery：
   - web：组件的全部状态 × 固定 fixture 写进 `apps/web/src/gallery/entries/*.tsx` 某页，组件加进该页 `covers`；新页在 `catalog.ts` 加 `{ id, title }`（浮层要截图前打开就加 `open`），再在 `registry.tsx` 挂上。`apps/web/src/gallery/gallery.test.ts` 拦漏登记的导出。
   - mobile：写进 `apps/mobile/src/dev/gallery/entries/` 对应分组，`gallery-coverage.test.ts` 拦漏登记。
5. 跑检查：`pnpm lint && pnpm types:check && pnpm design:check`，web 再跑 Gallery 回归，mobile 再跑 `pnpm vitest run --project mobile`；涉及交互时按 `e2e` skill 补 Playwright 验收，改原生依赖时按 `verify-mobile` skill 构建。

完成标准：组件、规格、Gallery 条目在同一提交；覆盖测试绿；新页有深浅两张基线，旧页的基线变化都能用这次改动解释。

## Gallery 与截图基线

Gallery 只渲染固定 fixture，不连 core、不连网；截图回归只截 Gallery。

- 回归与 axe：

  ```sh
  pnpm exec playwright test --config tooling/tests/playwright.config.ts tooling/tests/gallery.spec.ts
  ```

  失败时差异图在仓库根的 `test-results/` 下（`*-diff.png`、`*-actual.png`、`*-expected.png`），逐张看。

- 更新基线：只在变化都是预期的时候，加 `--update-snapshots` 重跑，提交对应的平台基线。
  - macOS 本机（darwin）：`pnpm exec playwright test --config tooling/tests/playwright.config.ts tooling/tests/gallery.spec.ts --update-snapshots`，提交 `tooling/tests/gallery.spec.ts-snapshots/*-web-darwin.png`。
  - linux（CI 与容器）：`pnpm gallery:linux --update-snapshots`。脚本用 Playwright 官方镜像（`mcr.microsoft.com/playwright:v<@playwright/test 版本>-noble`，固定 `linux/amd64`）在容器内装依赖、构建 Gallery 并写回 `*-web-linux.png`；不需要本机 Linux，也不会复用 macOS 的 `node_modules`。
  - 两套基线的文件名集合必须一一对应（当前 79 页 × 深浅）；改 Gallery 条目或截图尺寸时两套都要更新。只改一侧会让另一平台的 CI/本机回归缺基线。
  - Playwright 升级：改 `@playwright/test` 并 `pnpm install` 后，把 `.github/workflows/ci.yml` 的 `gallery-linux.container.image` tag 同步成同一版本（CI job 会校验二者相等），再 `pnpm gallery:linux --update-snapshots` 重生 linux 基线；本机 Chromium 版本变化也可能改变 darwin 栅格化，本机回归变红时同样重生 darwin 基线。
- axe 存量在 `tooling/tests/gallery-known-violations.ts`，每条限定页、规则、主题、节点上限。修好一条就删掉或调低上限；新增条目只用于确属 token 或组件存量、且本次不修的问题，并写原因。
- 本地看某页：`pnpm --filter @sigo/web exec vite --config vite.gallery.config.ts` 起开发服务器，打开 `/gallery.html?entry=<id>&theme=light|dark`。
- mobile Gallery 不进 `pnpm check`：按 `verify-mobile` skill 起 iOS 模拟器开发构建，`xcrun simctl openurl <UDID> sigo://dev/gallery` 打开，深浅各截一轮作证据。

## 约束

- 壳代码不写视觉字面值，`pnpm lint` 的 `sigo/shell-visual-literal`（`tooling/oxlint-plugin-sigo.mjs`，范围表 `SHELL_SCOPES`）会拦：web `apps/web/src` 里 `ui/` 以外不写字面色值、`[…px]` 任意值类名、样式对象 px 值和写死的字号行高字距；mobile `ui/`、`platform/theme/` 以外不写字面色值和写死的字号行高字距。图标 `size={18}`、`fontWeight` 不拦。lint 暂不覆盖的存量（`apps/web/src/styles.css` 旧工作台 px、mobile 壳的 NativeWind 布局任意值）也按同一规范处理，改到就清。
- token 或组件与画板不符时，改 token 源或组件，不在壳里局部覆盖。
- web / mobile 组件留在各自 `apps/*/src/ui`，`packages/` 保持 React-free；跨端只共享 token 和类型契约。
- 组件带依赖时先对齐版本，偏差写进 inventory 的依赖表。终端画布保持 Sigo 的 ghostty 实现。不迁入 Berth 的交易业务规则、资产语义和品牌资源；`pnpm audit:design`（需要本地 Berth 源码，`BERTH_SOURCE=/path/to/berth pnpm audit:design`）只核对源文件和导出，按需跑，不进质量门。

## 收尾

- 改了画板共享组件对应的代码组件，或改了画板会用到的 token：manifest 里对应条目的 `status` 和 `deviations` 跟着改（偏差带票号），`pnpm design:generate`。
- 界面会被用户看到的改动，交付前走 `design-review`。
- `pnpm check` 通过。
