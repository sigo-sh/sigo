# src/ui — 自建组件库（ADR-0035 / ADR-0185 / ADR-0186）

五层 foundation / primitives / patterns / trading / infra，唯一公开入口 `ui/index.ts`（= 权威清单）。归属判据：读数据或认路由的件留 `screens/<域>/`，不进 `ui/`。

```
│   │             # （当前仅 Placeholder：被 bot / more / explore 三域共同消费）
│   ├── ui/       # 自建组件库（ADR-0035 · 五层 ADR-0185），不装业务；唯一公开入口 ui/index.ts（= 权威清单）
│   │   ├── foundation/  # token 消费面：radius / hitTarget / motionTokens / buttonSize / fixedColors / toneClass
│   │   ├── primitives/  # 纯视觉零业务、不组合其他原语：Button / Card / Tag / Input / Spinner / Divider…
│   │   ├── patterns/    # 组合其他原语、仍零业务：Field / Callout / StatePanel / BottomActionBar / HoldButton…
│   │   ├── trading/     # 带涨跌 / 币种 / 方向语义、只认 props 不读数据：Coin / SideToggle / Stat / SignedText…
│   │   ├── infra/       # 底座与门：sheet（原生 TrueSheet 门）/ flash-list 门 / swipe-pager / pull-refresh / form-scroll-view
```

**归层判据**（ADR-0185 决策 1，按顺序问，第一个「是」就停）：

1. 读数据（hook / store / query）或认路由？ ⇒ **不进 `ui/`**，留 `screens/<域>/`（如盘口深度条 `screens/trade/OrderBookDepthBar`，ADR-0185 决策 5）
2. 是 Provider、单门、列表 / sheet / pager / 手势底座？ ⇒ `infra/`
3. 带涨跌 / 币种 / 方向语义（只认 props）？ ⇒ `trading/`
4. 是 token 消费面（刻度 / 常量 / tone 映射），不是组件？ ⇒ `foundation/`
5. 组合了其他原语？ ⇒ `patterns/`；否则 ⇒ `primitives/`

每组件一个 kebab-case 文件夹：`<Name>.tsx` + `<Name>.test.tsx` + `<Name>.gallery.tsx`（+ 可选纯数学 `*Math.ts`）。

**单一入口**（ADR-0185 决策 2）：`src/ui` 之外只准 `import { … } from "<…>/ui"`；测试替身 / 取值器走 `<…>/ui/testing`，仅测试文件可引。缺导出就去 `ui/index.ts` 对应层的分节补一行。TrueSheet / FlashList 单门的豁免在 `ui/infra/` 内部，与本条不冲突。

**API 约定**（ADR-0185 决策 3 / 4）：

- 全称命名：`Button` / `IconButton` / `HoldButton` / `BackButton` / `CardButton`，不写 `Btn` 一类缩写、不留别名导出。
- 变体轴只有三个名字：`variant`（外观）· `size`（尺寸档）· `tone`（语义色，值域 `long` / `short` / `warning` / `info` / `neutral` 取子集），不另起同义词。
- 尺寸只给枚举档，不开放 `height` / `padding` / `radius` / `fontSize` 数值 props。
- `className` 只收布局类（margin / flex / 宽度 / 定位），不得用来覆盖颜色、字号、圆角、内边距。
- `testID` 一律透传；无可见文字的可交互件 `accessibilityLabel` 在类型上必填。
- 异步动作件统一 `loading?: boolean`，转圈颜色由 `variant` / `tone` 推导，调用点不选色。转圈只走 `Spinner`，不留裸 `ActivityIndicator`。
- 变体用带类型的映射表实现，不引 `cva` / `tailwind-merge`（ADR-0121 决策 3）。

**字号**（ADR-0186）：只用阶梯档 `text-caption` / `text-label` / `text-body` / `text-title` / `text-title-lg` / `text-headline` / `text-display-sm` / `text-display` / `text-display-lg`。层内层级靠字重与颜色，不靠 0.5–1px 的字号差。RN style 必须给数字的地方读 `platform/theme/typeRamp.generated.ts` 的 `typeRamp.<档>.size`。阶梯源在 `packages/design-tokens` 的 `MOBILE_TYPE_RAMP`，改值改源后跑 `pnpm tokens:generate`，不要手改生成物。具名例外只有分享卡 artwork 与计算字号（基准仍取阶梯），见 ADR-0186「例外」。

**颜色**（ADR-0185 决策 6）：颜色只来自主题 token（`palette.generated.ts`）与 `ui/foundation/fixedColors.ts`（不随主题翻转的固定色：奖牌 / 网络圆点 / 币种品牌色 / 预测色板 / 分享卡色板）。文字着色走 `toneClass` / `SignedText`，不写 `? "text-long" : "text-short"`。hex 字面量的具名豁免只有二维码（`QrCard`）与主题加载前的兜底面（`RootErrorFallback` / `AppLockGate`），不走行内 `eslint-disable`。

**三道 lint 闸**（均 error 级、零白名单，`pnpm arch:rule-fixtures` 断言，表见根 [`ARCHITECTURE.md`](../../../../ARCHITECTURE.md)）：

| 规则 | 拦什么 | 依据 |
|---|---|---|
| `mobile-ui-entry/no-deep-ui-import` | `src/ui` 之外深 import `ui/<层>/…` | ADR-0185 决策 2 |
| `mobile-type-ramp/no-off-ramp-font-size-class` · `no-numeric-font-size` | `text-[Npx]` 任意值字号、rem 字号类 `text-xs` …、`fontSize` 数字字面量 | ADR-0186 决策 2 |
| `mobile-color/no-hex-color-literal` | 色源与具名豁免之外的 hex 字面量 | ADR-0185 决策 6 |

**Gallery**（ADR-0185 决策 7）：testnet 包可见（Preferences → About「Component gallery」/ 深链 `sigla-testnet://dev/ui`），mainnet 包不含 Gallery 代码。故事契约 `ui/gallery-kit/story.ts`（`defineStory({ components, summary, cases })`，`summary` 写一句用途与使用判据）。

- 同步闸 `ui/gallery-kit/gallerySync.test.tsx`：入口每个组件导出都要被某份 `*.gallery.tsx` 认领，缺了即红；非组件导出（hook / 纯函数 / 常量 / 数学模块）登记进 `NON_COMPONENT_EXEMPTIONS`；sheet 类 body 的故事带「open in sheet」case（故事里就地声明 `Sheet`，根部没有单例宿主）。

**新建组件的流程**：

1. **先查**：读 `ui/index.ts` 或打开 Gallery，确认没有现成组件或可扩展的组件。能扩展既有组件（加一个 `variant` / `size` / `tone` 档或一个槽位）就不新建。
2. **再问底座**：能用 bottom sheet 就用 sheet；行为原语不够才考虑 `@rn-primitives/<x>`（过 ADR-0121 决策 2 判据）；都不行才手搓。禁抄 `react-native-reusables` / nativewindui 源码。
3. **定层**：照上面归层判据定层与文件夹名。
4. **一次交齐**：组件 + 测试（经 `ui` 入口导入，只测 props → 渲染 / 回调 / a11y，不做快照）+ Gallery 故事 + `ui/index.ts` 对应分节的导出行（带一句用途注释）。
5. **迁完同类写法**（ADR-0185 决策 5）：同一张票负责把仓内同类手写全部换成新组件，不留第二份。
- ⚠️ 本地切 `EXPO_PUBLIC_HL_NETWORK` 后 `expo export` / metro 要 `--clear`：transform 缓存不按 env 值分键，会沿用上一网的折叠结果（mainnet 剔除 Gallery 靠 `src/screens/dev/ui-gallery/UiGalleryRoutes.tsx` 的字面量三元动态 import）。

## 第三方行为原语与底座选择

- **UI 原语**（ADR-0121（承 ADR-0035）+ ADR-0185 / ADR-0186）：**自建 `src/ui/` 组件库**（五层 foundation / primitives / patterns / trading / infra，唯一入口 `src/ui/index.ts`，testnet 包内 Gallery 可浏览全部组件；归层 / API 约定 / 字号 / 颜色 / 闸见上「组件库」）。**第三方行为原语两处：`@lodev09/react-native-true-sheet`（原生 Sheet 底座，ADR-0233，只在 `Sheet` 门里用）+ `react-native-pager-view`（横滑身，两种版式 `SwipeTabs` / `SwipePager` 共用，SIGLA-604）**；
  - 另有 iOS 系统原生交互两件（SIGLA-1677）：`@expo/ui` 的 SwiftUI 控件（只在原语内部用，宿主一律经 `ui/infra/swift-ui-host/SwiftUIHost` 单门——固定 `ignoreSafeArea="all"` 与主题，ESLint `SWIFT_UI_HOST_SINGLE_DOOR_BAN`，ADR-0253：`Menu` / `ContextMenu`，Android 退化 `ChoiceSheet`；SIGLA-1689 起加 `Toggle` / `Segmented` / `PercentSlider` / `EmptyState`（iOS 17+），Android 与 iOS 16 走原 JS 件，ADR-0203 决策 2）+ `@react-native-community/datetimepicker`（只在 `TimePicker` 里用）；
  - 列表行左滑动作走 RNGH 自带的 `ReanimatedSwipeable`（只在 `SwipeActions` 里用）、破坏性确认走 RN 内建 `ActionSheetIOS` / `Alert`（只在 `useConfirmDestructive` 里用，SIGLA-1680）。zeego 判据④ 否决，见 ADR-0126 §4.1）。🔒 **新建原语的顺序：先问能不能用 bottom sheet；不能 ⇒ `@rn-primitives/<x>` 自己贴本仓 token 的 className；两者都不行才手搓。禁止抄 `react-native-reusables` registry 源码**（连带 shadcn 21 token / `dark:` variant / 强制 `inlineRem:16`，全与 `palette.ts` 单源主题冲突）
