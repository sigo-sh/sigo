# Brand

Sigla 品牌标的单一源头（`@sigla/brand`，ADR-0342）。React-free、零运行时依赖：只出几何、图层数据、SVG 字符串，以及生成各端资产的脚本。

## 怎么改标

1. 改 `src/geometry.ts`（尺寸、比例）或 `src/layers.ts`（眼睛、分隔缝）。
2. `pnpm -F @sigla/brand gen:assets`：重写 `assets/` 规范 SVG 与光栅原料，以及 web / ops 的 favicon、web 锁版、`logo-512.png`、desktop `icon.png`。
3. `node apps/mobile/scripts/gen-icons.mjs`：用光栅原料合成 mobile 图标与开屏（两个网络的 App 共用同一套图标）。
4. 用了标的 OG 图：`pnpm -F web gen:og`。
5. 改字体或字标文字：`pnpm -F @sigla/brand gen:wordmark`。

产物全部入库，不进构建流程。web 的 `SiglaMark`（`apps/web/src/platform/shell/SiglaMark.tsx`，侧栏与落地页用）与启动占位（同目录 `BootFallback.tsx`）直接读 `markLayers`，不另写坐标。`SiglaMark` 挪进 `@sigla/uikit`、uikit 的 `LogoLoading` 换新动作，要等能把设计系统组件包发到 Design canvas（ADR-0342「后果」）。

## Language

**Twin Candles（双烛）**:
Sigla 的品牌标：两根叠放的 K 线蜡烛。大的是用户，平顶半闭眼在休息；小的是用户的 agent，睁眼看向右边的行情。概念是「你睡，它盯」。
_Avoid_: Depth Bars（旧标）、蜡烛小人、logo 和 icon 混称

**挖空标（Knockout Mark）**:
不带底色的 Twin Candles：形体随 `currentColor`，眼睛与分隔缝是真透明。用于界面内（侧栏、落地页、加载动画）、锁版与 OG 图。
_Avoid_: 透明 logo、白色 logo（颜色由所在文字色决定，不固定）

**图标格（Tile）**:
带底色方块的 Twin Candles，分 `dark`（近黑底米白形）与 `light`（反白）。平面图标格用于 favicon 与 `logo-512.png`；3D 图标格用于 App 图标。
_Avoid_: 把图标格当挖空标用在有底色的界面上

**尺寸档（Tier）**:
同一个标按渲染尺寸派生的三档：L（≥48px，完整主稿）、M（24–32px，去高光、加宽缝）、S（16px，加粗影线与缝、重画眼睛）。小档只做减法，不改造型。
_Avoid_: 一个图形通吃所有尺寸、按尺寸另画新造型

**锁版（Lockup）**:
挖空标 + 「Sigla」字标（Sigla Sans Bold 描成路径）的横排组合，整体随 `currentColor`。
_Avoid_: 用实时字体渲染字标
