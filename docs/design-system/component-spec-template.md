# 组件规格模板

每个组件旁边一份短规格，文件名 `<组件文件名>.spec.md`（如 `apps/web/src/ui/pane-card.tsx` 旁边是 `pane-card.spec.md`）。画板共享组件还没有代码组件时，规格先放 `docs/design-system/components/`（目录当前为空，按需新建），文件名用画板名（`RequestCard.spec.md`），实现时移到组件旁边并补 `component`。新增组件时一起写；改组件的结构、状态、token 或 props 时同一个提交更新规格。

`pnpm design:check`（检查项 `component-specs`，源码 [`tooling/design/src/component-specs.ts`](../../tooling/design/src/component-specs.ts)）会检查：

- 下面七个二级标题都在，名字不改。
- `component` 指向的文件和具名导出存在；组件旁边的规格必须写 `component`。
- 「Token」列的每个名字都在 `packages/design-tokens` 生成的 `theme.css` 或画板样式表里（写 CSS 变量名去掉 `--`；颜色写语义名，如 `surface-card`，不写 `color-` 前缀）。
- 写了 `board` 时：「状态」的属性和取值与画板 `data-props` 一一相同（`theme` 除外）；「Props 对应」表第一列覆盖画板 `data-props` 里除 `theme`、`$*` 以外的全部属性，不写画板没有的属性。
- 「组件 ·」开头的共享组件画板都有一份写了 `board` 的规格。

画板和代码对不齐（名字、props、视觉）的地方，在规格「偏差」一节说明，并在 [`docs/design/manifest.json`](../design/manifest.json) 对应条目的 `deviations` 记一条带票号的偏差；偏差只以 manifest 为准，规格里引用票号。

下面是模板正文，复制后替换尖括号内容。

```md
---
board: <画板名，不带 .dc.html；组件库组件没有画板时删掉这一行>
component: <仓库相对路径>#<导出名>
---

# <组件名> <中文名>

<一句话：它是什么、用在哪些画面。画板 [<画板名>](<相对路径>.dc.html)，设计决策 [NNNN](相对路径)。>

## 结构

<从外到内的块：根元素、头部、主体、底部条……每块一行，写清楚宽高、内边距这类规格时只写 token 名或画板里的数值。>

## 变体

<按平台或用途分的固定形态（如 `platform=desk / ios`）。没有就写「无」。>

## 状态

- `<画板 data-props 属性>`：<取值 1> / <取值 2>
- `<布尔属性>`：true / false

<每个状态在界面上的差别，一两句。只出现在代码里、画板没有的状态单独列在这段文字里，不写成上面的列表项。>

## Props 对应

| 画板         | 代码          | 说明                           |
| ------------ | ------------- | ------------------------------ |
| `<画板属性>` | `<代码 prop>` | 同名；或写清代码怎么表达这一项 |

## Token

- `<token 名>`：<用在哪里>

## 可访问语义

<role、aria-label、aria-pressed / aria-current、键盘焦点顺序、读屏文案。>

## 禁止

- <不许做的事，例如「不写字面色值」「蓝色只表示进行中」「非焦点内容不降不透明度」。>

## 偏差

<和画板不一致的地方，每条带票号；与 manifest 的 deviations 一致。没有就写「无」。>
```
