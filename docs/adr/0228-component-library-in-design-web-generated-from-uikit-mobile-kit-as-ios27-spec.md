---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0228. 设计稿里的组件库：web 由 uikit 真代码生成，mobile kit 是 iOS 27 规范、与代码对账

Date: 2026-10-31

## Status

Accepted（2026-10-31，大佬拍板）。

修订（不整份推翻）：

- [ADR-0184](0184-design-tokens-single-source-generated-per-shell.md) 决策 6（artifact 组件产物）：`tooling/design-system/build.mjs` 手写的 `EXPORTS` / `CARDS` 清单与 `previews/*.html` 手写卡片 → 决策 1、2：从 uikit 导出自动推导、由组件旁的卡片声明生成。
- [ADR-0193](0193-mobile-design-full-migration-editable-artboards-per-screen.md) 决策 2：Mobile kit 保留手画、命名对齐不变；**补充**决策 5、6 的对账机制。
- [ADR-0203](0203-mobile-align-ios-27-native-controls-and-liquid-glass-keep-brand-domain-layer.md) 决策 5（kit 尺寸来源 = iOS 27 实测值）：实测值进 `packages/design-tokens`，kit 与代码同读（决策 5）。

延续：canvas 是唯一活稿、`design/` 只读镜像（[ADR-0194](0194-design-canvas-read-only-mirror-in-repo.md)）· 判官四元组与 sha256 钉稿（[ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md)）· web 模式组件与页面模板（[ADR-0223](0223-web-design-system-coherence-roles-patterns-templates.md)）。

## 背景

- **web 在设计稿里看不到组件库。** canvas 有 70 张 Mobile kit 板，web 没有对应页。Sigla Design System artifact 只有 6 张组件卡（Button、BuyButton / SellButton、SideBadge、Badge、NumberField、SegmentedToggleGroup）；另 19 族已打包可挂载但无卡，界面上看不见；Dialog、Sheet、Drawer、Card、HoldButton、Command、ContextMenu、HoverCard 等根本没打包，稿里用不了，只能手拼——ADR-0223 统计的「15 张 web 稿零 `Sigla.*`、写死 hex」即源于此。
- **根因是手写清单。** `build.mjs` 的 `EXPORTS` / `CARDS` 由人挑选，uikit 新增导出不会进 bundle，也没有闸提醒。
- **两壳机制不同是合理的。** web 的真实运行时就是浏览器，uikit 打包上 canvas 与用户看到的一致；mobile 是 RN，且 ADR-0203 让 iOS 端控件走 SwiftUI / 系统原生（Toggle、Segmented、PercentSlider、Menu、ContextMenu、TimePicker、GlassIconButton、GlassBackdrop、EmptyState、原生导航栏、NativeTabs），浏览器渲染不了。
- **Mobile kit 领先于代码。** 它是 iOS 27 的目标规范（ADR-0203 修订了 0193 的尺寸来源，选中色修订「设计稿已改、`apps/mobile` 待跟进」），手画副本靠同名对齐，缺少发现漂移的手段。

## 决策

### 1. web 组件全量打包，清单自动推导

- `build.mjs` 不再手写 `EXPORTS`：从 `@sigla/uikit` 包根与 `patterns/` 的 index 导出推导，全部打进 `window.Sigla.*`。
- 只保留一份**显式排除名单**（如 chart、resizable、carousel 这类重依赖或 canvas 无意义的件），每条写理由。
- 浮层件（Dialog / AlertDialog / Sheet / Drawer / Popover / Tooltip / DropdownMenu / ContextMenu / HoverCard / Command）补 portal 挂载点与 `data-theme` 继承，在 artboard 内可直接渲染打开态。
- `TAILWIND_SOURCES` 同样由 esbuild metafile 推导（现已部分如此），不手抄。

### 2. 组件卡由组件旁的声明生成，一份声明两处产物

- 每个导出组件在源文件旁放 `<name>.card.tsx`：组件卡分组、变体矩阵（props 组合）、需要的 children 组合。不进 uikit 运行时导出。
- 生成器据此产出：
  - **DS artifact 组件卡**——每组件四主题（`web-dark` / `web-light` / `mobile-dark` / `mobile-light`）；Claude 照 DS 画新稿时靠它知道有哪些组件、怎么用。
  - **canvas「Web kit」页的 artboard**——按 Actions / Inputs / Navigation / Overlays / Display / Patterns / Templates 分组，dark / light 各一张，布局与 Mobile kit 页对称。板内只有 `<x-import component-from-global-scope="Berth.X">` 实例。
- 删 `tooling/design-system/previews/*.html` 手写卡片。
- **日常浏览入口 = canvas Web kit 页**（与 Mobile kit 并排、在画屏的地方）；DS artifact 是供应端（canvas 从它加载 token 与 bundle，Claude 读它的卡与 README），不要求人去翻。

### 3. Web kit 板是生成物，canvas 上不手改

- Web kit artboard 文件名前缀 `web-kit-`（`web-kit-actions.dc.html` 等），首行写生成标记；`design:lint` 拒绝与生成器输出不一致的 `web-kit-*` 文件。
- 改组件 = 改代码与 `.card.tsx` → 构建 → 发布 DS 与 Web kit 板（`design-edit` 流程）→ `design-pull`。
- `web-kit-theme` 收缩为全画布主题开关；其 token / 模式 / 模板展示由 Web kit 页的 Patterns / Templates 组取代（AppShell 与页面模板同样写 `.card.tsx`）。

### 4. 两道闸

- **覆盖闸**（`tooling/design-system` 单测）：uikit 包根、`patterns/` 的每个导出，要么有 `.card.tsx`，要么在排除名单里。新组件漏卡即红。
- **版本闸**（`design:check`）：以本地构建的 `bundle.js` / `bundle.css` 与镜像 `design/project/ds/berth/components/` 逐字比对；uikit 改了却没发布 DS、没拉取 canvas 即红。前提是 esbuild 构建确定性，落地票先验证。

### 5. mobile：iOS 27 尺寸进 token，kit 与代码同读

- ADR-0203 决策 5 的实测值（控件高度、圆角、命中区、导航栏 inline 54 / 大标题 106、栏按钮 36 玻璃圆等）进 `packages/design-tokens`，生成到 canvas `tokens.css` 与 `apps/mobile` 产物。
- Mobile kit 与 `apps/mobile/src/ui` 都引用这些 token，不写数值；尺寸漂移从结构上消除。

### 6. mobile：kit 声明契约，与代码 props 双向对账

- 每张 `Mobile*.dc.html` 带一段 `<script type="application/json" data-kit-contract>`：对应的 `src/ui` 导出名与各 prop（`variant` / `size` / `tone` 等）取值集。
- 对账脚本用 TypeScript compiler API 读 `src/ui` 的 props 联合类型比对：
  - **代码有、kit 无** → 红（稿漏了）。
  - **kit 有、代码无** → 不红，输出「代码待跟进」清单（kit 先行是常态，这份清单就是 iOS 27 对齐的 backlog）。
- 视觉保真靠真 iOS 渲染：`src/ui` 的 `*.gallery.tsx` 在 iOS 27 模拟器截图，与 kit 板逐件并排比对，作为 kit 改版与原语实现票的验收证据。手画原生控件以 Apple iOS 27 Design Resources 与模拟器实测为准。

## 被否的替代

- **mobile 也用 react-native-web 打包真代码。** iOS 27 外观恰由跑不进浏览器的 SwiftUI / 系统控件负责，只能写 `.web.tsx` 替身，最需要像 iOS 的那批仍是手画；且会把领先代码的规范板变成现状镜像，设计无法先行。
- **混合：品牌件 RN-web、原生件手画。** 同一 kit 两种来源，每次都要先判断某件归哪种，成本高于省下的手画。
- **手画 Web kit（与 Mobile kit 对称）。** 把 mobile 的漂移问题复制到 web，丢掉「画布即代码」。
- **Storybook。** 与 DS 组件卡功能重复，多一个查看器、多一份维护。
- **web 组件库只放 DS artifact、canvas 不建页。** 浏览入口与画屏处分离，与 Mobile kit 不对称；由同一声明生成后，canvas 页不增加维护点。

## 后果

- 设计师在 canvas 上能看到完整 web 组件库，且就是 uikit 本身；画屏不再需要手拼浮层 / 卡片。
- uikit 每加一个导出要同时写 `.card.tsx` 或进排除名单；改组件后要走「构建 → 发布 → 拉取」，否则版本闸红。发布仍只能在 Claude 会话里做（ADR-0184 决策 6、ADR-0194）。
- Mobile kit 继续手画，但尺寸走 token、props 走对账、视觉走模拟器截图，漂移可被发现；「代码待跟进」清单让 kit 先行有据可查。
- `design/project/ds/berth/README.md`「Not synced」组件段与 `tooling/design-system/README.md`「加一个组件」段随落地票改写。

## 落地

父票与子票见 Linear（标题含「ADR-0228」），阻塞边以 Linear 原生关系为准。
