# 画板导出物

画板源码 `.dc.html` 是画布（Claude Design）的模板，浏览器直接打开不渲染。这个目录放给仓库和 agent 读的两样导出物：

- `<Board>.spec.md`：结构化规格，`pnpm design:generate` 生成，提交。
- `<Board>/<状态>.<主题>.png`：状态截图，`pnpm design:render` 在本地用无头 Chromium 渲染，2×，不提交（gitignore）。

两样都只从仓库里的画板源码生成，任何 agent、worktree、CI 都能重建，不依赖画布或大佬的账号。

## 目录与命名

```text
docs/design/export/
  README.md                  本文件（手写）
  <Board>.spec.md            规格，pnpm design:generate 生成
  <Board>/                   pnpm design:render 生成，gitignore
    <状态>.<主题>.png
```

- `<Board>` 是画板文件名去掉 `.dc.html`，如 `PaneCard`。
- `<状态>`：按画板 `data-props` 的属性顺序写 `属性-取值`，多个属性用 `__` 连接，如 `status-attention__focused-true__view-terminal__chatAvailable-false`。非字母数字字符换成 `-`。manifest 记录不带状态、或画板没有 manifest 记录时写 `default`。
- `<主题>`：画板 `theme` 属性的取值（`dark`、`light`）。画板没有 `theme` 属性（Foundations、MainCardsLight、IOSLockScreen 等）时只出一张，写 `fixed`。
- 应有哪些截图以每份 `spec.md` 的「状态截图」表为准，表里给出每张的状态、主题和文件名。

## 「每组状态」怎么算

沿用 [`manifest.json`](../manifest.json) 的状态记录口径：

- manifest 的每条记录是一组状态。记录里写成 `a|b` 的属性展开成具体取值，各属性取笛卡尔积。
- 记录里没写的属性保持画板默认值（见 `spec.md` 的属性表）。
- 不同平台的同一组状态只截一次。
- 每组状态在画板的每个主题下各截一张，深色和浅色都要有。

## 规格 `<Board>.spec.md`

由 `pnpm design:generate`（[`tooling/design/src/spec.ts`](../../../tooling/design/src/spec.ts)）解析画板源码全量生成，同一个命令还会重写 README 里的生成区块。不要手改。内容包括：

- 源码哈希：`sha256:` 加画板源码字节 sha256 的前 16 位。
- 状态表：`data-props` 全部属性（类型、取值、默认值）、manifest 记录，以及应有的截图。
- 共享组件：`<dc-import>` 引用的组件和传入的属性。
- Token：引用的全部 `var(--…)`，以及画板在自己 `<style>` 里定义的变量。后者要迁进 design-tokens。
- 结构：只保留语义元素（section、button、h1…）、带 role 或 aria-label 的元素、控制流（`sc-if` 写成「若」，`sc-for` 写成「逐项」）和组件引用。纯布局的 div、span 不列，图标只记一个 svg。
- 文案：分两部分。模板部分是全部文字节点，加上 aria-label、title、placeholder、alt。脚本部分是脚本字符串里的界面文字，即默认数据和按状态切换的文案。脚本文案按规则挑：含汉字的都收；英文排除样式片段、小写标识符、驼峰标识符、文件名和色值。

画板源码变了，或 manifest 改了，都要重新运行 `pnpm design:generate`。没有重新生成时 `design:check` 报 error。

## 状态截图

### 渲染

```bash
pnpm design:render                       # 全部画板 × spec.md 表里的全部状态
pnpm design:render PaneCard MainChanges  # 指定画板
pnpm design:render PaneCard --state changesState=failed --theme light   # 表外的单个状态
pnpm design:render MainChanges --out .scratch/boards                     # 换输出目录
```

渲染器（[`tooling/design/src/render.ts`](../../../tooling/design/src/render.ts)）在 node 里按画布的模板语义把画板展开成静态 HTML：跑 `renderVals()`（脚本在 vm 沙箱里，只给 `DCLogic`），`{{ 路径 }}` 点号查找，`sc-if` / `sc-for`，`<dc-import>` 递归挂载子画板。`/_blob/…` 样式表按 [`canvas-stylesheets.json`](../canvas-stylesheets.json) 换回仓库里的生成样式表，字体照画板 `<helmet>` 从 Google Fonts 加载。然后 Playwright 按 `canvas.json` 的 `w × h`、设备像素比 2 截图。全库约 400 张，几十秒。

只渲染首帧：事件、`setState`、动画不执行。要看交互后的样子，就把它做成画板的一个状态（`data-props` 的 enum / boolean 轴）。

### 和画布的一致性

本地渲染以画布为准。渲染器只复现画布模板语义里画板实际用到的部分；画板用到了渲染器不认识的写法，`design:check` 的 `render` 项会报 error，而不是悄悄画错。和画布逐张对照过的范围记在下面，扩大范围时追加：

- 2026-12-03：画布「All artboards（.png zip）」导出的全部 57 张画板（默认状态、默认主题，2×）逐张对照，阈值 24/255。55 张差异 ≤ 0.67%，余下集中在 `●`、`❯` 这类符号开头的行：等宽字体的 Google Fonts 子集不含这些字形，回退字体的宽度和画布差 1–2px，整行跟着平移。可以接受，对照时看到只在这类行上的细红线不用追。
- 同次发现：画布只调 `renderVals()`。TerminalViewport、TerminalSearch 当时写的是 `render()`，在画布里整张空白；已改名，`render` 检查此后把 `render()` 报成 error。
- 未覆盖：非默认状态、浅色主题只在默认值为浅色的画板上对过。校准方法见 [`design-board` skill](../../../.agents/skills/design-board/SKILL.md)「校准本地渲染」。

### `design:check` 的 `render` 项

不开浏览器，只展开模板：每张画板的每个应有状态都要能展开——脚本能跑、`renderVals()` 返回对象、`<dc-import>` 的画板存在、模板洞的首段在作用域里（拼错名字或 `renderVals()` 漏返回会被抓到）。全库不到一秒，报 error。

PNG 不提交，所以没有「截图过期」这回事：要看图就现渲染。

## 字面色值

画板不写字面色值，包括 `#hex`、`rgb()`、`hsl()`、`oklch()` 这类函数和 CSS 具名颜色。颜色一律用 design-tokens 生成的 `var(--…)`。检查范围是样式位置：`style`、`fill`、`stroke` 等颜色属性，`data-props`，`<style>` 正文，以及脚本字符串。模板文案不查，`url(#id)` 片段引用也不算。

SIGO-135 之前的存量记在 [`literal-colors.baseline.json`](../literal-colors.baseline.json)：每张画板每个值允许的处数。规则如下：

- 超出基线就报 error：新写的字面色值，或已有的值多写了一处，都算超出。
- 存量清掉以后基线还没收紧，也报 error。这时运行 `pnpm design:baseline` 收紧基线，这个命令只会减少处数，不会放宽。
- 不要手往基线里加条目。
