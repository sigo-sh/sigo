# 画板导出物

画板源码 `.dc.html` 离开画布不渲染。这个目录放给仓库和 agent 读的两样导出物：每张画板一份结构化规格 `<Board>.spec.md`，以及每组状态一张 PNG。两样都记录导出时的画板源码哈希，`pnpm design:check` 按哈希判断是否过期。

## 目录与命名

```text
docs/design/export/
  README.md                  本文件（手写）
  <Board>.spec.md            规格，pnpm design:generate 生成
  <Board>/
    <状态>.<主题>.png         状态截图，在画布里截
    shots.json               截图登记，pnpm design:shots <Board> 生成
```

- `<Board>` 是画板文件名去掉 `.dc.html`，如 `PaneCard`。
- `<状态>`：按画板 `data-props` 的属性顺序写 `属性-取值`，多个属性用 `__` 连接，如 `status-attention__focused-true__view-terminal__chatAvailable-false`。非字母数字字符换成 `-`。manifest 记录不带状态时写 `default`。
- `<主题>`：画板 `theme` 属性的取值（`dark`、`light`）。画板没有 `theme` 属性（Foundations、MainCardsLight、IOSLockScreen、IOSStateEmpty、IOSStateOffline 等）时只截一张，写 `fixed`。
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

### 前置条件

- 大佬账号下的 claude.ai 画布：<https://claude.ai/artifact/2FSRp3nSNUK87fQegUSBrT>，仅所有者可见。agent 自己的环境、headless 浏览器、未登录的浏览器都打不开。
- 内置浏览器：Claude 桌面 app 的 Browser pane，已登录大佬账号。截图和读页面都在这里做。
- 画布里的 token 样式表是当前生成版本。`pnpm tokens:generate` 改了 `sigo-desk.css` / `sigo-ios.css` 后，要在画布里重新上传，并替换各画板 `<head>` 里的 `/_blob/…` 地址（见 [设计稿 README](../README.md)「共享组件与画板约定」）。SIGO-130 改名后还没重新上传，在那之前截的图颜色不对，不要提交。
- 画布里的画板源码和仓库一致：在画布里改了画板，先同步回仓库，再运行 `pnpm design:generate`，确认 `pnpm design:check` 没有 error。

### 步骤

1. 运行 `pnpm design:check --verbose`，列出待截图和已过期的画板。逐张打开 `<Board>.spec.md` 的「状态截图」表。
2. 在内置浏览器打开画布，选中这张画板。在属性编辑器里把 `theme` 和表里这一行的属性设成对应取值，表里没写的属性保持默认。
3. 只截画板本身，不截画布 UI。尺寸取画板在 `canvas.json` 里的 `w × h`，没有时取 `data-props.$preview`。设备像素比取 2，图片像素是画板尺寸的 2 倍。PNG 存到 `docs/design/export/<Board>/<文件名>`，文件名照抄表里那一列。
4. 截完一张画板的全部状态后，运行 `pnpm design:shots <Board>`，生成 `shots.json` 登记每张图的 PNG 哈希和截图时的画板源码哈希。不带参数时登记全部画板。PNG 没变的保留原来的源码哈希，只有新放入或替换过的 PNG 记为当前源码。
5. 运行 `pnpm design:check --strict`，确认这张画板不再有提示。PNG 和 `shots.json` 一起提交。

截图怎么从内置浏览器落成文件、怎么只截画板框，还没有实跑过（见下节）；第一次实跑时确认，写进 [`design-board` skill](../../../.agents/skills/design-board/SKILL.md)「截状态 PNG」。发布画板到画布、同步 token 样式表也在那里。

### 缺截图时 `design:check` 怎么处理

截图缺失、没登记或早于当前源码，都只报 warning（pending），不让 `pnpm check` 失败。`pnpm design:check --strict` 会把这些 warning 当失败。

理由：PNG 只能在大佬账号的画布里截，agent 的 worktree 和 CI 都补不出来。报 error 的话，任何改画板的票都会卡在 `pnpm check` 上，只能把 PNG 检查整个关掉。规格 `spec.md` 可以离线重新生成，所以它过期或被手改时报 error。防漏靠两处：出画板流程（design-board skill）要求跑 `--strict`；每次 `pnpm check` 的输出都会列出待截的画板。

能离线修的截图问题仍报 error：`shots.json` 写坏了、目录里有 manifest 状态之外的 PNG、有不对应任何画板的目录。

当前状态：画布里的样式表还是 SIGO-130 改名前的旧版，全部画板都处于 pending，未验证。

## 字面色值

画板不写字面色值，包括 `#hex`、`rgb()`、`hsl()`、`oklch()` 这类函数和 CSS 具名颜色。颜色一律用 design-tokens 生成的 `var(--…)`。检查范围是样式位置：`style`、`fill`、`stroke` 等颜色属性，`data-props`，`<style>` 正文，以及脚本字符串。模板文案不查，`url(#id)` 片段引用也不算。

SIGO-135 之前的存量记在 [`literal-colors.baseline.json`](../literal-colors.baseline.json)：每张画板每个值允许的处数。规则如下：

- 超出基线就报 error：新写的字面色值，或已有的值多写了一处，都算超出。
- 存量清掉以后基线还没收紧，也报 error。这时运行 `pnpm design:baseline` 收紧基线，这个命令只会减少处数，不会放宽。
- 不要手往基线里加条目。
