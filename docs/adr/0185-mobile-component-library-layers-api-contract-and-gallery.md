---
status: accepted
date: 2026-10-22
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0185. mobile 组件库系统化：五层目录、单一入口、统一 API 约定、App 内 Gallery

Date: 2026-10-22

## Status

Accepted（2026-10-22，大佬拍板，grill-with-docs 会话产出）。落地父票 [SIGLA-1582](https://linear.app/forsigner/issue/SIGLA-1582)。字号阶梯另立 [ADR-0186](0186-mobile-type-ramp-in-design-tokens-zero-arbitrary-font-size.md)。

延续不动：自建视觉原语、不引组件 kit（[ADR-0035](0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)）· `@rn-primitives/*` 准入判据与「禁抄 react-native-reusables registry」（[ADR-0121](0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md)）· token 单一真相源（[ADR-0184](0184-design-tokens-single-source-generated-per-shell.md)）· gorhom / FlashList 单门（ADR-0176 / ADR-0124）· 输入框三件（ADR-0136）。

## 背景

`apps/mobile/src/ui/index.ts` 平铺 57 个导出（AGENTS.md 仍写「25 原语」），2026-10-22 全仓扫描实测：

- **可发现性差**：同一形状各屏重写——行内「错误 + 重试」面板 5 份几乎逐字相同、带底色提示框 17 处、上标签下数值的统计格 6 处（字号 11–22 不等）、排序控件 5 处、底部操作栏 5 处、胶囊 tab 4 处；`Btn` 无 `loading`，约 27 处手写「转圈 / 文字」三元。
- **已有原语被绕开**：手搓下划线 tab 3 处（有 `LineTabs`）、裸 `Pressable` 当按钮 7 处、裸 `View` 当卡片 7 处；`screens/trade/positions/cardPrimitives.tsx` 的 `CardBtn` 已被跨域 import，且禁用态仍用 SIGLA-548 ③ 废除的整钮 `opacity-40`。
- **入口不唯一**：228 处走 `ui` 包根，165 处（136 文件）深 import `ui/Xxx`。
- **分层不清**：纯视觉原语、组合件、交易语义件、sheet / 列表底座同在一个平铺目录。
- **命名缩写**：`Btn` / `IconBtn` / `HoldBtn` / `BackBtn`。
- **无预览**：设计协作只能在业务屏里找组件。

## 决策

### 1. 五层目录，每组件一文件夹

```
src/ui/
  foundation/   token 消费面：radius、motionTokens、buttonSize、fixedColors
  primitives/   纯视觉零业务：Button、Card、Tag、Input、Toggle、Spinner、Divider…
  patterns/     原语组合、仍零业务：SettingsGroup、ChoiceSheet、Callout、StatePanel、BottomActionBar…
  trading/      带交易语义但只认 props、不读数据：Coin、SideToggle、Stat、ChangeBadge、SignedText…
  infra/        底座与门：sheetHost、FlashList 门、PullRefresh、手势 hook
  index.ts      唯一公开入口
```

每个组件一个文件夹：`Button/Button.tsx` + `Button.test.tsx` + `Button.gallery.tsx`（+ 纯数学 `*Math.ts`）。归层判据：读数据 / 认路由 ⇒ 不进 `ui/`（留 `screens/<域>/`）；带涨跌 / 币种 / 方向语义 ⇒ `trading/`；否则按「是否组合其他原语」分 `primitives/` 与 `patterns/`；Provider、门、手势底座 ⇒ `infra/`。

### 2. 单一入口，深 import 是 lint error

`apps/mobile` 内 `src/ui` 之外一律 `import { … } from "<…>/ui"`，ESLint error 级禁深 import `ui/**`（同铁律 1「跨 context 走包根」）。gorhom / FlashList 单门豁免不变——门在 `ui/infra/` 内部，豁免按新路径改写。

### 3. 全称命名

`Btn` → `Button`、`IconBtn` → `IconButton`、`HoldBtn` → `HoldButton`、`BackBtn` → `BackButton`、`CardBtn` → `CardButton`。codemod 一次改完，不留别名导出。

### 4. 组件 API 约定

- 变体轴三名固定：`variant`（外观）· `size`（尺寸档）· `tone`（语义色 `long` / `short` / `warning` / `info` / `neutral`），各组件取其子集，不另起同义词。
- 尺寸只给枚举档，不开放 `height` / `padding` / `radius` / `fontSize` 数值 props（沿 ADR-0136 `Field` 的做法）。
- `className` 只收布局类（margin / flex / 宽度 / 定位），不得覆盖颜色、字号、圆角、内边距。
- `testID` 一律透传；无可见文字的可交互件 `accessibilityLabel` 必填。
- 异步动作件统一 `loading?: boolean`，转圈颜色由 `variant` / `tone` 推导，调用点不选色。
- 变体用带类型的映射表实现，不引 `cva` / `tailwind-merge`（ADR-0121 决策 3）。

### 5. 一类写法只有一份

抽出或扩展一个组件的那张票，负责把仓内同类手写全部迁完，不留第二份。`DepthRow` 例外：深度条是交易域件，收敛到 `screens/trade/order-book/OrderBookDepthBar`，不进 `ui/`。

### 6. 硬编码颜色

hex 字面量 ESLint error 级禁止，具名豁免两类：
- **主题加载前渲染**的兜底面（`RootErrorFallback`、`AppLockGate`）与**必须黑白才能稳定识别**的二维码——原地保留并注释原因。
- 不随主题变的固定色（排行榜奖牌、网络标识圆点）——集中到 `ui/foundation/fixedColors.ts`，不进主题 token（不破坏 light / dark 镜像语义）。

> 落地补记（SIGLA-1606）：规则 `mobile-color/no-hex-color-literal`（`tooling/eslint-rules/mobile-color.mjs`），罩面 = `apps/mobile/{src,app}` 运行时源码（测试替身与 `scripts/` 出图工具不在罩面）。放行名单写死在规则模块、由 `arch:rule-fixtures` 逐条对账：色源两处（`palette.generated.ts` · `fixedColors.ts`）+ 具名豁免两类（二维码 = `QrCard` 一处，原三份 `QRCodeStyled` 收敛于此；兜底面 = 上述两文件）；不走行内 `eslint-disable`。扫描时另有同性质的固定色一并并入 `fixedColors`：币种品牌色（`Coin`）、预测市场候选色板、分享卡恒定色板（原 `platform/share-card/shareCardColors.ts`，二维码色归 `QrCard`）。

### 7. App 内 Gallery，testnet 可见

- 路由 `app/dev/ui/index.tsx`（按五层分节的列表）+ `app/dev/ui/[component].tsx`（单组件页）。
- 单组件页内容 = 该组件 `*.gallery.tsx` 导出的变体网格（含 disabled / loading 等状态）+ 页内局部 light / dark 切换（局部覆盖主题变量，不改全局偏好）+ 一句用途与使用判据。props 以 TS 类型为准，不写第二份文档；不做缩略图。
- **可见性 = 构建期网络**：`process.env.EXPO_PUBLIC_HL_NETWORK === "testnet"`（`hlNetwork.ts` 已是构建期钉死、运行期不切）。Gallery 实现走动态 `import()`，mainnet bundle 里该分支常量折叠为 false、代码不进产物；路由在 mainnet 下重定向回首页。入口 = Preferences 的 About 组 Version 下一行（仅 testnet 渲染），深链 `sigla://dev/ui` 同效。
- **同步闸**：vitest 断言 `ui/index.ts` 每个组件导出都有对应 `*.gallery.tsx`；非组件导出（store / 门 / 数学模块 / hook）进显式豁免表。漏登记即红。

### 8. 不抽包

组件库留 `apps/mobile/src/ui`。第二个 RN 消费方出现再抽 `packages/mobile-uikit`（ADR-0035 原判据）。

## Considered Options

- **Storybook for React Native** — 否。它要另起一棵 provider 树，与 gorhom sheet 单例、根 `<View>` 的 `vars()` 主题注入、metro 双实例 canonicalize 三处既有约束都要重新摆一遍，另需过 ADR-0126 准入；它真正的价值（故事与组件同居 + 注册表 + 机器闸）自建 Gallery 一样拿到。
- **只在 `index.ts` 分节注释、不拆目录** — 否。分层只活在注释里没有约束力，新组件仍会平铺；目录即分层，归层判据可 review。
- **深 import 收口设基线冻结** — 否。存量 165 处一次 codemod 可清，冻结等于留债。
- **保留 `Btn` 等缩写** — 否。缩写无收益，且与 web `@sigla/uikit` 的 `Button` 互译要人脑。
- **引 `@rn-primitives/*` 或抄 RNR / nativewindui** — 否（ADR-0121 不动）。本次抽取的 18 个候选全是纯视觉件，过不了 ADR-0121 决策 2 判据 2；需要时参考 rn-primitives（MIT）实现手写，不加依赖。nativewindui Pro 源码许可禁止再分发，且两端各走原生风格与本仓统一品牌视觉方向相反。
- **Gallery 只进 Debug 包** — 否。设计师在 TestFlight testnet 包上验收是核心用例。

## Consequences

- **大面积机械改动**：目录重组 + 深 import 收口（136 文件）+ 改名（约 877 处引用），codemod + typecheck + 单测兜底。下单票据 / 转账 / Withdraw 的按钮与输入框被波及，属签名活路径，testnet QA 跑通方可上生产。
- `apps/mobile/AGENTS.md` 的「UI 原语」行与 `src/` 结构图随之改写（删「25 原语」，改指五层与 Gallery）。
- 新增 ESLint 闸三条（深 import / hex 字面量 / 由 ADR-0186 带来的字号），均 error 级、零白名单（hex 的两类具名豁免除外）。
- 新增组件必须同时交 `*.gallery.tsx`，否则同步闸红。
