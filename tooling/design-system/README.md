# @sigla/design-system

三件事：

1. **壳内 token 产物**（ADR-0184 决策 3）：读 `@sigla/design-tokens`，产出入库的壳内产物——`packages/uikit/src/styles/theme.css`（`:root` / `.dark` 取值块 + `@theme inline` 桥接 + `@theme` 字号扩展）与 `apps/mobile/src/platform/theme/palette.generated.ts`。
2. **artifact token 产物**（决策 6）：[Sigla Design System artifact](https://claude.ai/artifact/EFqhyUJ6KFvzGNdtxp7KX8) 的 `project/tokens.json` 与 `project/README.md`（`src/artifact.ts`）。
3. **组件产物**：把 `@sigla/uikit` 的选定组件打成 artifact 的 live preview 能直接加载的一个 classic script + 一份样式表。artifact 的字体 / logo 上传件不归这里。

```sh
pnpm tokens:generate   # 重新生成 token 产物（改 packages/design-tokens 后必跑；= --filter @sigla/design-system tokens）
pnpm tokens:check      # 产物与源是否一致（不写盘；CI gates job 跑）
```

`src/outputs.test.ts` 在 `pnpm test` 里断言同一件事；`tokens:check` 另校验 artifact README 的 token 引用。

## artifact 产物

```sh
pnpm --filter @sigla/design-system build                 # → tooling/design-system/dist/project/
pnpm --filter @sigla/design-system build -- --out <dir>   # 指定输出目录（写到 <dir>/project/）
```

`dist/project/` 与 artifact 的 `project/` 路径一一对应，构建产物不入库（artifact 是消费方，仓库里不留第二份）。

| 文件 | 内容 |
|---|---|
| `tokens.json` | DS artifact 的 list 形态：color 四个主题 = design-tokens 四个 mode（`web-dark` 在首位，缺值的 mode 页面回落它）；spacing / radius / size / shadow / zIndex 各 `{tokens:[…]}`；字号样式名 `type-*`。`var(--x)` 落成 `{x}` 别名，`color-mix()` 本地解成 hex。usage 取自 design-tokens 的 token 元数据，缺值 / 运行期 / 对比度豁免由生成器补注 |
| `README.md` | `artifact/README.md`（人写的使用规则）+ 生成的「对比度豁免」段 |
| `components/bundle.js` | esbuild IIFE，`window.Sigla = { Button, BuyButton, SellButton, … }`；React / ReactDOM 读全局（artifact 侧加载 React 18） |
| `components/bundle.css` | 只扫被打包组件（含 `*.card.tsx`）与本包 `src/` 运行时的 Tailwind v4 utilities |
| `components/<Card>/preview.html` | 由 uikit 的 `<name>.card.tsx` 生成（`src/kit.ts`），每张卡一个 |
| `components/Cover/preview.html` | 原样拷自 `artifact/Cover.html` |

另有一份**不进 DS artifact** 的 canvas 侧产物，写到 `<out>/canvas/`：`web-kit-<group>[-light].dc.html`（Web kit 页的板，7 组 × dark / light，首行 `@generated:web-kit` 标记）与 `boards.json`（摆板清单：文件 → 标题 / 宽 / 高，写 `canvas.json` 时用）。

### README 的 token 引用

`artifact/README.md` 里引用 token 一律写行内代码 `` `--<name>` ``（= CSS 变量名）。生成器把它们与 tokens.json 全部列表族的名字比对，不存在即报错（`build` / `tokens:check` / `pnpm test` 都会红）。不带 `--` 的行内代码（`text-xs`、`bg-card` 这类 class）不参与校验。

### 发布

暂由 agent 执行（无 CI 凭证通道，ADR-0184 决策 6）：把 `dist/project/` 下改动的文件按同名路径发到 artifact，最后一次调用里改 `project/design-system.json` 的 `lastChange`，`via` 记 commit（`Claude Code · berthlab/berth@<sha>`）。artifact 侧不要手改 tokens.json / README.md——下次发布会被覆盖。

## 两条约束

- **`bundle.css` 不带取值。** 只带 `theme.css` 的 `@theme inline` 桥接（`--color-background: var(--background)`…），`:root` / `.dark` 的取值块不进来——值归 artifact 的 `tokens.css`。两边都带，后加载的 `bundle.css` 会盖掉页面上的 token 编辑。
- **dark 变体认 `[data-theme="web-dark"]` / `[data-theme="mobile-dark"]`**，不是 web 壳的 `.dark` class：artifact 的主题开关写在 `<html data-theme>` 上，id 即 design-tokens 的 mode。

## 加一个组件

`window.Sigla` 的导出面从 `@sigla/uikit` 自动推导（ADR-0228 决策 1）：`ui/*.tsx` 的每个文件 + 包根（含 `patterns/`）的值导出全部进 bundle，**不用登记**。但每个导出模块要有一张**组件卡**，否则覆盖闸（`src/exports.test.ts`）红：

1. 在组件源文件旁写 `<name>.card.tsx`（`patterns/` 同理），具名导出 `card`（一张）或 `cards`（多张）：
   ```tsx
   import type { ComponentCard } from "../card";
   import { Row } from "../card";
   import { Button } from "./button";

   export const card: ComponentCard = {
     name: "Button", // PascalCase，全局唯一；DS artifact 里是 components/Button/
     group: "Actions", // Actions / Inputs / Navigation / Overlays / Display / Patterns / Templates
     height: 200, // 内容区高度（px），同时决定 Web kit 板高度，写够
     render: () => <Row label="variant">…变体矩阵 / children 组合…</Row>,
   };
   ```
   `Row`（矩阵行）与 `Stage`（浮层舞台）来自 `packages/uikit/src/card/`，不进包根导出，也不进 `dist`。浮层件用 `Stage` + `open` / `defaultOpen` 摆打开态（模态的 Dialog / Sheet / Drawer 也按默认 modal 渲染）。
2. 不想要卡：模块**不打包**（重依赖 / canvas 无意义）→ `src/exports.ts` 的 `EXCLUDED_MODULES`；**打包但无视觉**（provider / hook）→ `CARD_EXEMPT_MODULES`。两处都要写理由。
3. `pnpm --filter @sigla/design-system build`：同时产出 DS artifact 的 `components/<name>/preview.html` 与 canvas 的 Web kit 板（`<out>/canvas/`）。改了卡 = 改了板，按 `design-edit` 流程发布到 canvas，再 `design-pull`；`src/kit.test.ts` 比对镜像里的板与生成器输出，不一致即红。

其余：同名导出跨模块冲突会在构建时报错；Tailwind 扫描面由 esbuild metafile 推导，不手抄。`design:lint` 拒手改的 `web-kit-*` 板（`web-kit-theme` 是手写的主题开关板，除外；标记与手写板名单唯一来源 `src/kit-marker.mjs`）。`design:check` 的版本闸每次本地构建，把 `bundle.js` / `bundle.css` 与生成的 Web kit 板逐字比对镜像；改了 uikit 或 `.card.tsx` 没发布 DS、没 `design-pull` 即红（ADR-0228 决策 4）。

## 浮层件在 artboard 内渲染

Dialog / AlertDialog / Sheet / Drawer / Popover / Tooltip / DropdownMenu / ContextMenu / HoverCard / Select / Menubar 默认 portal 到 `document.body`，取不到 artboard 的 `data-theme`。用 `Sigla.OverlayScope`（`src/overlay-scope.tsx`，仅进 canvas bundle）包住：它持有 `data-theme` 并经 uikit 的 `PortalContainerProvider` 充当 portal 挂载点；卡片里用 `Stage`（同一机制，主题继承外层 `data-theme`）。`OverlayScope` 留给手写稿屏需要浮层打开态时用。

## 与 web 壳的差异

不走 React Compiler（web 壳经 `@rolldown/plugin-babel` 注入），产物只差 memo，不影响样式与行为。
