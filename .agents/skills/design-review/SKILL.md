---
name: design-review
description: 交付界面改动前使用：改了 web / mobile 界面、组件或 token，要证明实现像画板且没有视觉和可访问性回退时，跑 Gallery 截图回归和 axe，生成实现截图与画板 PNG 同尺寸、同状态的并排对照图，把证据写进报告和票。出画板走 design-board，改 token 和组件走 design-system。
---

# 设计对照：交付界面前的证据

设计 harness 的最后一道门。`pnpm check:full` 中的 Gallery Playwright 用例拦组件截图变化和 axe 回退；本 skill 补上自动检查拦不了的一项：**实现像不像画板**。画板 PNG 由 `pnpm design:render` 从源码现渲染，对照图带像素差异栏和差异比例；比例只是线索（假数据、字体栅格化都会贡献差异），结论由 agent 和大佬看图下，证据进票。

## 1. 圈定对照范围

从这次改动出发，在 `docs/design/manifest.json` 里找出受影响的条目：`target` 指向改过的路由或组件，或改过的 token 被那张画板引用（`export/<Board>.spec.md` 的 Token 节）。每条记录按 `fixture` 展开成 状态 × 主题，就是一行待对照项：

```sh
pnpm design:fixtures <画板…> --out .scratch/design-review
```

清单写到 `--out` 下的 `plan.md`：`gallery:` 行带 Gallery 地址和状态选择器，给了 `--gallery-origin` 时先渲染需要的画板 PNG，再自动截实现、出对照图，并把差异比例写进清单；`mobile-gallery:`、`e2e:`、`manual:` 行列进「需手动取图」，附命令或 skill。`fixture` 的格式和必填规则见 `design-board` 第 3 步；清单缺行说明 manifest 少了记录或 fixture，先补齐再对照。

| 画板 | 状态 | 主题 | 平台 | 画板 PNG | 实现截图来源 |
| ---- | ---- | ---- | ---- | -------- | ------------ |

画板 PNG 路径和文件名照 `spec.md`「状态截图」表，缺了就 `pnpm design:render <Board>`（不提交，随时重建）；实现截图来源是 Gallery 页、本地页面或某个平台 skill 的实测。只有 enum / boolean 属性是状态轴，数据属性（如 PaneCard 的 `notice`、`exit`、`offline`）不进组件画板的 PNG；对照这类变体时找用到它的页面画板（如 DeskStatePanes）的 PNG。

完成标准：每个受影响条目的每组状态 × 每个主题都在表里，没有对应画板的改动单独列出并写「无画板，按决策和组件库」。

## 2. Gallery 回归与 axe

```sh
pnpm exec playwright test --config tooling/tests/playwright.config.ts tooling/tests/gallery.spec.ts
```

- 全绿才继续。红了先看仓库根 `test-results/` 里的 `*-diff.png`：变化是这次改动的预期结果，按 `design-system`「Gallery 与截图基线」更新基线（macOS 的本机基线，和 CI 用的 linux 基线各一套）；不是预期的，就是回归，回去修。
- axe 失败不登记了事。只有确属 token 或组件存量、本次不修的，才按 `design-system` 写进已知违规并说明原因。
- 改了 mobile 组件：按 `verify-mobile` skill 在 iOS 模拟器开 `sigo://dev/gallery`，相关分组深浅各截一张。

完成标准：命令的通过行数、基线变更文件列表（若有）、mobile Gallery 截图路径（若有）都记下来。

## 3. 实现截图

截图尺寸、状态、主题要和画板 PNG 一致：尺寸取 `docs/design/canvas.json` 里这张画板的 `w × h`，设备像素比 2，状态按 manifest 记录设好。

- 组件级（共享组件、组件库）：截 Gallery 页 `gallery.html?entry=<id>&theme=<主题>`（开发服务器见 `design-system`），用 `--selector` 只截那一个组件，比如 `'section[data-slot=pane-card]:has([role=alert])'`；Gallery 页面带标题和多组状态，按画板尺寸截整页对不上。
- 页面级、无需登录的本地页面：直接给 URL，由下一步的脚本截。
- 需要账号、真实 core 或真机的画面：按 `verify-web` / `verify-desktop` / `verify-mobile` skill 起环境、把界面摆到对应状态，存 PNG 到证据目录。

## 4. 并排对照图

`pnpm design:fixtures` 已经为每条 `gallery:` 行跑过下面的脚本；需要单独补对照时手工调用：

```sh
node .agents/skills/design-review/side-by-side.mjs \
  --impl <实现.png 或 URL> --board docs/design/export/<Board>/<状态>.<主题>.png \
  --out <证据目录>/<Board>__<状态>.<主题>.compare.png \
  [--size 1440x900 | --selector <css>] [--theme dark]   # --impl 是 URL 时二选一
```

脚本出三栏：实现、画板、差异（灰底上标红的是单通道差值超过 24/255 的像素），标出像素尺寸，不一致时标红；stdout 末行是 `差异：x.xx%（N 像素）`。两边尺寸不同时不算差异，先把实现截图尺寸对齐画板（`canvas.json` 的 `w × h`，2×）。画板 PNG 缺失时右栏是占位，先 `pnpm design:render`。

读差异栏：成片的红块是结构或布局不同，要解释；只在文字边缘的细红线多半是字体栅格化或假数据不同。差异比例不设硬阈值，但报告里要写，前后两轮对比时能看出是否收敛。

逐张看图，对每一行下结论：

- **一致**：结构、信息层级、文案、状态表现、颜色语义和画板相同。
- **偏差**：写清哪里不同、为什么，在 manifest 对应条目加 `deviations`（带票号），`pnpm design:generate`。
- **回去修**：实现错了，修完从第 2 步重来。

完成标准：表里每一行都有结论和对照图路径，偏差都进了 manifest。

## 5. 证据

报告和票里写：

- Gallery 命令与结果（通过数、基线变化、axe 已知违规变化）。
- 对照表：每行的画板、状态、主题、对照图路径、差异比例、结论。
- 未验证：没跑的平台，以及缺什么条件。
