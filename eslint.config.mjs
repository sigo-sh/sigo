import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import js from "@eslint/js";
import tanstackQuery from "@tanstack/eslint-plugin-query";
import prettier from "eslint-config-prettier";
import checkFile from "eslint-plugin-check-file";
import importX from "eslint-plugin-import-x";
import jsxA11y from "eslint-plugin-jsx-a11y";
import playwright from "eslint-plugin-playwright";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import storybook from "eslint-plugin-storybook";
import globals from "globals";
import tseslint from "typescript-eslint";

import { contractBoundaryPlugin } from "@sigla/eslint-rules/contract-boundary";
import { headlessRenderDerivation } from "@sigla/eslint-rules/headless-render-derivation";
import { linguiPhPlaceholder } from "@sigla/eslint-rules/lingui-ph-placeholder";
import { mobileColor } from "@sigla/eslint-rules/mobile-color";
import { mobileGutter } from "@sigla/eslint-rules/mobile-gutter";
import { mobileScreen } from "@sigla/eslint-rules/mobile-screen";
import { mobileTypeRamp } from "@sigla/eslint-rules/mobile-type-ramp";
import { mobileUiEntry } from "@sigla/eslint-rules/mobile-ui-entry";
import { noDirectIdLibPlugin } from "@sigla/eslint-rules/no-direct-id-lib";
import { packageByFeature } from "@sigla/eslint-rules/package-by-feature";
import {
  platformRuntimeGates,
  serverReachableFiles,
} from "@sigla/eslint-rules/platform-runtime-gates";
import { quoteFormatGate } from "@sigla/eslint-rules/quote-format-gate";
import { screenIdentityGate } from "@sigla/eslint-rules/screen-identity-gate";
import { sentryImportFencePlugin } from "@sigla/eslint-rules/sentry-import-fence";
import { shellContextRootMock } from "@sigla/eslint-rules/shell-context-root-mock";
import {
  LINGUI_BOUNDARY_FILES,
  SHELL_PERCENT_UNIT_FILES,
  shellConvergence,
} from "@sigla/eslint-rules/shell-convergence";
import {
  SHELL_NO_SERVER_GATE_FILES,
  shellNoServerGate,
} from "@sigla/eslint-rules/shell-no-server-gate";
import { viMockPath } from "@sigla/eslint-rules/vi-mock-path";
import { walletCustody } from "@sigla/eslint-rules/wallet-custody";
import { walletErrorShape } from "@sigla/eslint-rules/wallet-error-shape";
import {
  WEB_DESIGN_SCALE_FILES,
  WEB_DESIGN_SCALE_IGNORES,
  WEB_TYPE_RAMP_MARKETING_DIRS,
  webDesignScale,
} from "@sigla/eslint-rules/web-design-scale";

// 收集 typescript-eslint config 数组里的 @typescript-eslint/ 规则，保持 preset 原严重度（error）。
// 存量已清零，type-aware 规则不再降 warn 走 baseline；新增违规由 `pnpm lint:repo` 直接拦。
function typeCheckedTsRules(configs) {
  const out = {};
  for (const cfg of configs) {
    if (!cfg.rules) continue;
    for (const [name, value] of Object.entries(cfg.rules)) {
      if (name.startsWith("@typescript-eslint/")) out[name] = value;
    }
  }
  return out;
}

// 抽出共享 selector，避免在 override 里重复声明时漂移
// flat config 同 rule key 后者整体替换前者，金融块必须重列 useRequest
const USE_REQUEST_SELECTOR = {
  selector:
    "ImportDeclaration[source.value='ahooks'] > ImportSpecifier[imported.name='useRequest']",
  message:
    "禁用 ahooks.useRequest。统一用 @tanstack/react-query 的 useQuery/useMutation（详见 coding-standards skill react.md §API 请求）。",
};

// 金融算术硬规则：禁 Number()/parseFloat()/.toNumber() 后乘除（JS 浮点漂移）
// 仅乘除：减法理论也漂移但金融代码里 Number() + 减法极少见，加减不禁（排序/索引高频合法）
// 复合赋值（*=, /=）当前金融代码无使用案例，未纳入；如未来出现，加 AssignmentExpression[operator=/^[*\/]=$/]
const FINANCIAL_FLOAT_SELECTORS = [
  // 1. Number(x) * y
  {
    selector: "BinaryExpression[operator='*'] > CallExpression[callee.name='Number']",
    message:
      "金融算术禁 Number(x) * 乘法：JS 浮点漂移（0.1 * 2311 = 231.10000000000002）。改 BigNumber 全程：BigNumber(price).multipliedBy(size).toFixed(p, ROUND_CEIL)。详见 AGENTS.md §金融算术硬规则。",
  },
  // 1b. Number(x) / y
  {
    selector: "BinaryExpression[operator='/'] > CallExpression[callee.name='Number']",
    message:
      "金融算术禁 Number(x) / 除法：JS 浮点漂移。改 BigNumber 全程：BigNumber(a).dividedBy(b)。",
  },
  // 2. parseFloat/parseInt 后乘
  {
    selector: "BinaryExpression[operator='*'] > CallExpression[callee.name=/^parse(Float|Int)$/]",
    message: "金融算术禁 parseFloat/parseInt 后乘除：浮点漂移风险。改 BigNumber 全程。",
  },
  // 2b. parseFloat/parseInt 后除
  {
    selector: "BinaryExpression[operator='/'] > CallExpression[callee.name=/^parse(Float|Int)$/]",
    message: "金融算术禁 parseFloat/parseInt 后乘除：浮点漂移风险。改 BigNumber 全程。",
  },
  // 3. bn.toNumber() 后乘（先转 number 再算等于放弃精度）
  {
    selector: "BinaryExpression[operator='*'] > CallExpression[callee.property.name='toNumber']",
    message: "金融算术禁 .toNumber() 后乘除：BigNumber 链应保持 BN 直到最终 toFixed/toString。",
  },
  // 3b. bn.toNumber() 后除
  {
    selector: "BinaryExpression[operator='/'] > CallExpression[callee.property.name='toNumber']",
    message: "金融算术禁 .toNumber() 后乘除：BigNumber 链应保持 BN 直到最终 toFixed/toString。",
  },
];

// 金融取整禁 Math.ceil/floor/round（浮点漂移）。与 FINANCIAL_FLOAT_SELECTORS 合并到同一
/**
 * 交易写路径唯一入口的禁列（ADR-0108 决策 7）——**结构性**替代原来那份 525 行逐文件枚举的
 * 写入口审计脚本（`scripts/trading-write-entry-audit.mjs`：一次改名即失效，在干净主干上就是红的）。
 *
 * 只说两件事：
 *   ① 各市场的 exchange repository 是**原始写面**，只准被各 context 自己的 headless 持有
 *      （写 hook / actions 桶）；壳里出现即错。
 *   ② 折叠工厂（`createTradingWriteAction` / `useTradingWriteAction`）只准被 account 自身与
 *      各 context 的 `headless/actions/` 用——壳里出现＝又在拼第二套判据。
 *
 * **组合子 `combineTradingWriteActions` 刻意不在禁列**：跨市场批量入口只有壳能跨 context 组合
 * 成品动作（SIGLA-450），那是合法用法。
 */
const TRADING_WRITE_FACTORY_BAN = {
  name: "@sigla/account",
  importNames: ["createTradingWriteAction", "useTradingWriteAction"],
  message:
    "写动作的折叠只归各交易 context 的 headless/actions/（ADR-0108 决策 3）。别处消费成品 action（disabled / reason / isPending / run）；跨市场批量用 combineTradingWriteActions 组合成品，不要自己折门与裁决。",
};

const TRADING_WRITE_SURFACE_BANS = [
  TRADING_WRITE_FACTORY_BAN,
  {
    name: "@sigla/account",
    importNames: [
      "TradingWriteIntentContext",
      "TradingWriteIntentControl",
      "useTradingIntentGate",
      "useTradingSigner",
      "useTradingWriteIntent",
    ],
    message:
      "壳不得持有原始 signer 或完整交易门。业务写入口只消费各 context 发布的 TradingWriteAction；被动观察用 useTradingGateKind，明确的开启交易入口用 useRequestEnableTrading（ADR-0108 Addendum）。",
  },
  {
    name: "@sigla/perps",
    importNames: [
      "useCancelAllOrders",
      "useCancelOrder",
      "useCloseAllPositions",
      "useExchangeRepo",
      "useModifyOrderMutation",
      "useOrderSubmitOutcome",
      "usePlaceOrder",
      "useStartChase",
      "useSubmitPositionTpsl",
      "useTerminateTwap",
      "useUpdateIsolatedMargin",
      "useUpdateLeverage",
    ],
    message:
      "exchange repository 是原始写面，只准 contexts/perps 自己的 headless 持有（ADR-0108 决策 7）。壳要写就消费 headless/actions/ 的成品动作，或 context 的 toast-free 写 hook。",
  },
  {
    name: "@sigla/spot",
    importNames: ["useSpotExchangeRepo", "useTerminateSpotTwap"],
    message:
      "exchange repository 是原始写面，只准 contexts/spot 自己的 headless 持有（ADR-0108 决策 7）。",
  },
  {
    name: "@sigla/outcome",
    importNames: ["useCancelOutcomeOrder", "useCloseOutcomePositions", "useOutcomeExchangeRepo"],
    message:
      "exchange repository 是原始写面，只准 contexts/outcome 自己的 headless 持有（ADR-0108 决策 7）。",
  },
  {
    name: "@sigla/lending",
    importNames: ["useLendingRepay", "useLendingSupply", "useLendingWithdraw"],
    message:
      "Lending 原始 mutation 只归 context 的成品写动作持有；壳消费 useLendingSupplyActions / useLendingWithdrawActions / useLendingRepayActions（ADR-0108 Addendum）。",
  },
  {
    name: "@sigla/prediction",
    importNames: [
      "ClobOrderResult",
      "PredictionOrderIntent",
      "PredictionOrderRejected",
      "PREDICTION_SETUP_STEPS",
      "classifyPredictionReject",
      "useOrderDraft",
      "usePredictionEnableTrading",
      "usePredictionSubmitOrder",
      "usePredictionTradingGate",
      "useTickSize",
    ],
    message:
      "Prediction 下单只消费 usePredictionOrderTicket 的成品 interface；账户、草稿、tick、setup、session 与拒单裁决属于 context 内部（ADR-0067 Addendum 3）。",
  },
];

/**
 * ADR-0157 保留的常驻护栏（§4「禁 `@react-navigation/bottom-tabs` 的 lint 规则保留」）：`apps/mobile` 的
 * 底部导航是 expo-router 的 NativeTabs（系统 `UITabBarController` / Material 3 底栏），不是 bottom-tabs
 * 的 JS 自绘 bar。`@react-navigation/bottom-tabs` 不是 `apps/mobile` 的声明依赖，只是被 expo-router 提到根
 * `node_modules`（本仓 `node-linker=hoisted`，所以 import 得到的其实是单例——这条禁令**不是**为了
 * 防 phantom dep 崩，而是防「又退回 JS 渲染的 bar、丢掉系统 bar」）。
 *
 * `@react-navigation/native` 刻意**不禁**：它是 apps/mobile 的显式依赖，`useIsFocused` /
 * `ThemeProvider` 有多处正当用法，expo-router 自身也 import 它。
 *
 * 用 patterns 而非 paths：要连 `@react-navigation/bottom-tabs/*` 子路径一并咬住。
 */
const BOTTOM_TABS_BAN = {
  group: ["@react-navigation/bottom-tabs", "@react-navigation/bottom-tabs/*"],
  message:
    "底部 tab bar 交给系统渲染（src/screens/navigation/TabsLayout.tsx，走 expo-router 的 NativeTabs，ADR-0157）。底部留白用 src/platform/navigation/TabBarSpacer（取 insets.bottom），别退回 bottom-tabs 的 JS 容器。",
};

/**
 * ADR-0123 决策 7 的常驻护栏：`apps/mobile` 的图片层已全量换 expo-image（SIGLA-652），
 * 「mobile 不用裸 RN `Image`」自此是不变量。`ImageBackground` 当前全仓 0 处使用，一并禁是堵等价绕路。
 *
 * 用 paths + importNames 而非 patterns：`react-native` 这个 source 本身当然合法，
 * 只有这两个具名导出要拦（`ImageStyle` / `ImageSourcePropType` 等类型不在此列）。
 *
 * 🔒 `apps/web` 不受此约束——web 走 `<img>`，不装 expo-image。故本常量只挂 apps/mobile 的块。
 */
const BARE_RN_IMAGE_BAN = {
  name: "react-native",
  importNames: ["Image", "ImageBackground"],
  message:
    '图片只走 expo-image，apps/mobile 不留裸 RN Image / ImageBackground（ADR-0123 决策 1/7）。改 import { Image } from "expo-image"，且每个渲染点显式写 cachePolicy="memory-disk"——官方默认 \'disk\' 不给内存层，用默认值等于白迁。resizeMode → contentFit 不是 1:1（stretch→fill，repeat 无对应值）。',
};

/**
 * `BARE_RN_IMAGE_BAN` 的等价绕路（SIGLA-684 缺口 1）：`Animated.Image` 是**成员访问**——被 import 进来的
 * 符号叫 `Animated`（reanimated 是默认导出、RN 自带的那个是 `react-native` 的具名导出），`Image` 在
 * import 语句里根本不出现，故 `importNames` 结构上拦不住**两种来源**。而 SIGLA-652 改掉的 `Coin.tsx`
 * 原文正是这一形——本仓刚消灭的写法，恰恰是 `no-restricted-imports` 那道闸射不到的那一种。
 * 故另上 `no-restricted-syntax` 选择器。
 *
 * 两个形态都堵：
 *   ① JSX 位置 `<Animated.Image …/>`——解析为 `JSXOpeningElement` + `JSXMemberExpression`，是真实绕路形态；
 *   ② 值位置 `const C = Animated.Image`——普通 `MemberExpression`，赋给变量再渲染是同一件事的绕路。
 * `Animated.ImageProps` / `Animated.ImageStyle` 等类型不在此列（property 名不匹配），与 Image 闸同口径。
 *
 * ⚠️ **选择器认的是 `Animated` 这个绑定名**，故仍有三条残留绕路，刻意不追（esquery 做不到跟踪绑定，
 * 硬追只能靠枚举别名，代价是误报 + 永远追不全）：`import { Animated as RNAnimated }` 后的
 * `RNAnimated.Image` · 计算成员 `Animated["Image"]` · 解构 `const { Image } = Animated`。
 * 三者都不是任何人会自然写出的形态（本仓零处），定位是「拦住手滑与复制粘贴」，不是防对抗。
 */
const ANIMATED_IMAGE_SELECTORS = [
  {
    selector:
      "JSXOpeningElement[name.type='JSXMemberExpression'][name.object.name='Animated'][name.property.name=/^Image(Background)?$/]",
    message:
      '图片只走 expo-image，apps/mobile 不留 Animated.Image / Animated.ImageBackground（ADR-0123 决策 1/7）。要动画就 import { Image } from "expo-image" 后自己包：`const AnimatedImage = Animated.createAnimatedComponent(Image)`（reanimated），并显式写 cachePolicy="memory-disk"——官方默认 \'disk\' 不给内存层，用默认值等于白迁。',
  },
  {
    selector: "MemberExpression[object.name='Animated'][property.name=/^Image(Background)?$/]",
    message:
      '图片只走 expo-image，apps/mobile 不留 Animated.Image / Animated.ImageBackground（ADR-0123 决策 1/7）。把它赋给变量再渲染是同一条绕路：改 `Animated.createAnimatedComponent(Image)`（Image 来自 expo-image），渲染点显式写 cachePolicy="memory-disk"。',
  },
];

/**
 * SIGLA-892 / ADR-0122 的常驻护栏：apps/mobile 的 className 里不准出现 NativeWind 动画 / 过渡类。
 *
 * 这些类由 `react-native-css-interop` 在 JS 侧 `makeMutable` + `withRepeat` / `withTiming` 驱动，
 * 卸载不 `cancelAnimation`——`animate-pulse` 实测在 UI runtime 上泄漏永不结束的每帧回调（32 分钟
 * 累积 ~310 条，CPU 111%）。硬闸是 `apps/mobile/tailwind.config.js` 的 corePlugins（类不编译），
 * 本条负责在写的当下给出报错与正确写法，免得「写了类却静默无效」。
 *
 * 射程：`className` / `*ClassName` 属性里的字符串字面量与模板串片段。存在常量表里再引用的类名
 * 射不到——那条由 corePlugins 兜底（写了也不生效），不追。
 */
const CSS_INTEROP_ANIMATION_CLASS =
  "/(^|\\s)(animate-|transition(-|\\s|$)|duration-|ease-|delay-)/";
const CSS_INTEROP_ANIMATION_MESSAGE =
  'apps/mobile 不准用 NativeWind 动画 / 过渡类（animate-* / transition* / duration-* / ease-* / delay-*，SIGLA-892 / ADR-0122）：css-interop 在 JS 侧驱动、卸载不停，会在 UI 线程泄漏每帧回调。改用 Reanimated 4 原生 CSS animation / transition：`<Animated.View style={{ animationName: css.keyframes({...}), animationDuration: motionDurations.x, animationIterationCount: "infinite" }} />` 或 `transitionProperty` 一组；时长 / 缓动取 src/ui/foundation/motionTokens.ts。样板见 src/ui/primitives/skeleton/Skeleton.tsx、src/ui/trading/side-toggle/SideToggle.tsx。';
const CSS_INTEROP_ANIMATION_SELECTORS = [
  {
    selector: `JSXAttribute[name.name=/^className$|ClassName$/] Literal[value=${CSS_INTEROP_ANIMATION_CLASS}]`,
    message: CSS_INTEROP_ANIMATION_MESSAGE,
  },
  {
    selector: `JSXAttribute[name.name=/^className$|ClassName$/] TemplateElement[value.raw=${CSS_INTEROP_ANIMATION_CLASS}]`,
    message: CSS_INTEROP_ANIMATION_MESSAGE,
  },
];

/**
 * ADR-0124 决策 7 的常驻护栏：`apps/mobile` 的列表层已全量换 FlashList v2（SIGLA-663/664/665），
 * 「mobile 不留裸 `FlatList` / `SectionList` / `VirtualizedList`」自此是不变量。
 *
 * 🔒 **不按行数分档**：本仓实证过「让写代码的人自判这列表长不长」不可执行——全仓最长的 9,465 行
 * 列表被票面、`AGENTS.md`、静态盘点三处同时漏掉。故闸一刀切，不开白名单。
 * 真需要 `ScrollView` + `.map()` 的面（订单簿 / 持仓订单 / 历史表）本来就不 import 列表组件，闸射不到。
 *
 * 与 `BARE_RN_IMAGE_BAN` 同型：paths + importNames，只拦这三个具名导出，
 * `FlatListProps` / `ListRenderItemInfo` 等类型不在此列（换库后它们本就该从 `src/ui` 拿）。
 */
const BARE_RN_LIST_BAN = {
  name: "react-native",
  importNames: ["FlatList", "SectionList", "VirtualizedList"],
  message:
    '列表只走 src/ui 的 FlashList 单门（ADR-0124 决策 2/3/7），apps/mobile 不留裸 FlatList / SectionList / VirtualizedList。改 import { FlashList } from "…/ui"；**原生 sheet 内**改 SheetFlashList（配 large 档，ADR-0233）。不是列表的面（订单簿 / 持仓订单 / 历史表）用 ScrollView + .map()，别 import 列表组件。',
};

/**
 * ADR-0124 决策 5 的配套：FlashList 的 `remapProps`（NativeWind className→style）注册与出口绑在
 * `src/ui/infra/flash-list/FlashList.ts` 同一个模块体上，绕开这道门直接 import 上游包 = 拿到**未注册**的组件。
 *
 * 与 `BARE_RN_LIST_BAN` 是两条独立的绕路：前者拦「换回 RN 内置」，本条拦「越过单门」。
 * 门自身（`src/ui/infra/flash-list/FlashList.ts`）由紧随 12b 的那块 override 放行——那不是白名单，那是门本身。
 */
const FLASH_LIST_SINGLE_DOOR_BAN = {
  name: "@shopify/flash-list",
  message:
    'FlashList 组件与类型从 src/ui 的单门拿（`import { FlashList } from "…/ui"`），别直接 import @shopify/flash-list（ADR-0124 决策 5）：remapProps 的 className→style 注册挂在 ui/infra/flash-list/FlashList.ts 的模块体上，绕开这道门拿到的是未注册的组件。门缺哪个类型出口就去 ui/infra/flash-list/FlashList.ts 补一行。',
};

/**
 * SIGLA-641 触觉单一门面的配套（SIGLA-680 落）：`src/platform/haptics/haptics.ts` 是唯一准 import
 * `expo-haptics` 的文件，屏与原语只准调门面出口的四个语义 API——iOS/Android 分流、偏好闸门、
 * fire-and-forget 全绑在门面模块体上，绕门就全丢了。
 *
 * 与 `FLASH_LIST_SINGLE_DOOR_BAN` 同型：paths 单条 source 禁引。门自身由紧随 12b / 12b-door 的
 * 那块 override 放行——那不是白名单，那是门本身。
 */
const HAPTICS_SINGLE_DOOR_BAN = {
  name: "expo-haptics",
  message:
    "触觉只走 src/platform/haptics/ 的单门（SIGLA-641），别直接 import expo-haptics：iOS/Android 分流、偏好闸门、fire-and-forget 全绑在门面内部，绕门就全丢了。对外只调四个语义 API（hapticSuccess / hapticError / hapticSelection / hapticImpact）。",
};

/**
 * ADR-0233 / SIGLA-1918：gorhom `@gorhom/bottom-sheet` 已整体退役（依赖、宿主与 patch 一并删除），bottom sheet
 * 统一走原生 TrueSheet 的 `Sheet` 门。本条**没有门**——它是防回潮的退役依赖禁列，任何文件 import 即报错。
 */
const GORHOM_RETIRED_BAN = {
  name: "@gorhom/bottom-sheet",
  message:
    "gorhom 已退役（ADR-0233 / SIGLA-1918），别再 import @gorhom/bottom-sheet：bottom sheet 用 src/ui 的 Sheet + useSheet，滚动容器用 SheetScrollView / SheetFlashList，输入框用 Input / Field / SearchField。",
};

/**
 * ADR-0233：原生 sheet（TrueSheet 4.0.1，带关闭吞点击原生 patch）只走 `src/ui/infra/sheet/Sheet.tsx` 一扇门——
 * 原生配置、生命周期适配与观察信号集中在门内，升级 / patch 复核只看这一处。功能用 `Sheet` + `useSheet`。
 * 测试替身经 vitest alias 指到 `src/ui/infra/sheet/nativeSheetFake.ts`（不 import 本包，射不到）。
 */
const TRUE_SHEET_SINGLE_DOOR_BAN = {
  name: "@lodev09/react-native-true-sheet",
  message:
    "原生 sheet 只走 src/ui 的 Sheet 门（ADR-0233），别直接 import @lodev09/react-native-true-sheet：功能内 `const sheet = useSheet<T>()` + 就地 `<Sheet controller={sheet}>`，滚动容器用 SheetScrollView / SheetFlashList。",
};

/**
 * ADR-0203 决策 8 / SIGLA-1692：图标只走 `src/ui` 的 `Icon` 单门——iOS 画 SF Symbols（`expo-symbols`）、
 * Android 画 Ionicons（`@expo/vector-icons`），字形名经 `ui/foundation/iconName.ts` 的单一映射表对照。
 * 绕门直接 import 任一上游 = 另一端拿不到对照字形（iOS 画回 Ionicons，或 Android 拿到一个不存在的 SF 名）。
 *
 * 门三处（由紧随 12b 的 12b-icon-door 块放行，**减的是门，不是白名单**）：
 *   - `src/ui/primitives/icon/Icon.tsx`：Android / 测试实现（Ionicons）；
 *   - `src/ui/primitives/icon/Icon.ios.tsx`：iOS 实现（SymbolView）；
 *   - `src/ui/foundation/iconName.ts`：映射表，键域对 Ionicons `glyphMap` 做类型校验（type-only import）。
 * 测试里的 `vi.mock("@expo/vector-icons", …)` 是调用表达式不是 import，射不到也不该射。
 */
const ICON_SINGLE_DOOR_BANS = ["@expo/vector-icons", "expo-symbols"].map((name) => ({
  name,
  message: `图标只走 src/ui 的 Icon 单门（ADR-0203 决策 8），别直接 import ${name}：iOS SF Symbols / Android Ionicons 的分流与字形对照都在门内。改 import { Icon } from "…/ui"，字形名用 IconName（ui/foundation/iconName.ts 映射表的键），新图标先在表里补一行。`,
}));

/**
 * SIGLA-2153：SwiftUI 宿主只走 `src/ui/infra/swift-ui-host/SwiftUIHost.tsx` 一扇门。门固定 `ignoreSafeArea="all"`：
 * `@expo/ui` 的 `Host` 默认尊重 safe area，内嵌控件被滚进透明玻璃头下时 SwiftUI 会自己把内容推出头区、与 RN 布局脱钩
 * （导入钱包页实测分段控件压住说明文字）。只禁 `Host` 这一个具名导出，`Picker` / `Menu` 等 SwiftUI 视图照常从上游拿。
 */
const SWIFT_UI_HOST_SINGLE_DOOR_BAN = {
  name: "@expo/ui/swift-ui",
  importNames: ["Host"],
  message:
    'SwiftUI 宿主只走 src/ui/infra/swift-ui-host/SwiftUIHost 门（SIGLA-2153），别直接 import @expo/ui/swift-ui 的 Host：门固定 ignoreSafeArea="all" 与 App 主题，裸 Host 滚进玻璃头下会被 SwiftUI 推出头区、与 RN 布局错位。',
};

/**
 * SIGLA-816：本地 KV 只走 `src/platform/storage/kvStore.ts` 一扇门。门在任何读写之前给 kv-store 那条
 * SQLite 连接设 `busy_timeout` + WAL（默认配置下并发写直接报 `database is locked`）；绕门直接 import
 * `expo-sqlite/kv-store` 就不能保证配置先于第一次读写。`expo-sqlite` 主入口同禁：自己开库是另一条连接，
 * 正是锁冲突的来源。只罩 `src/**` 非测试文件（12b）：测试里 import kv-store 拿的是 vitest 替身。
 */
const KV_STORE_SINGLE_DOOR_BANS = ["expo-sqlite/kv-store", "expo-sqlite"].map((name) => ({
  name,
  message: `本地 KV 只走 src/platform/storage/kvStore.ts 的单门（SIGLA-816），别直接 import ${name}：门在第一次读写前给 kv-store 连接设 busy_timeout + WAL。改 import { kvStore } from "…/platform/storage/kvStore"。`,
}));

// 12b 的 deep-import 禁列单独抽常量：`src/ui/infra/flash-list/FlashList.ts` 那块 override 要原样复用它
// （flat config 同 rule key 后者整体替换前者，override 必须把 paths / patterns 各自列全）。
const MOBILE_DEEP_IMPORT_BAN = {
  group: ["@sigla/*/src/*"],
  message:
    "apps/mobile 是薄壳，跨 context 只能 import 对方包的 published index（ADR-0007 / ADR-0010），禁深入其 src 内部。",
};

// 12b 的 paths 里与 `src/ui/infra/flash-list/FlashList.ts` 那块 override **共用**的部分（= 12b 全部禁列减去单门那条）。
// 名字带 SHARED_WITH_LIST_DOOR 是刻意的：它不是「12b 的 paths」，别照名当全集用。
// SIGLA-680 起也承载触觉单门那条（12b / 12b-door 都要它，而 FlashList.ts 不 import expo-haptics，
// 12b-door 挂着无害）；haptics 门自身由紧跟其后的 override 用 filter 减掉这一条放行。
// 也承载 gorhom 退役禁列（SIGLA-1918 起无门）与 TrueSheet 单门（门自身由 12b-true-sheet-door 减掉放行）。
const MOBILE_PATHS_SHARED_WITH_LIST_DOOR = [
  // 重列 axios：flat config 同 key 后者整体替换前者。12b / 12b-door 此前双双漏了这条，于是
  // `src/**` 与列表单门**既吃不到 block 4 的 axios 禁用、也吃不到 12m 重列的那份**。
  // 这与 SIGLA-685 票面点名的 12c 缺口是**同一个**缺陷的三个落点，不是两件事；三处一起补，
  // 补完 `apps/mobile` 全包（含 `app/**`、含列表单门）的 axios 禁用才真正连成一片。
  {
    name: "axios",
    message:
      "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
  },
  ...TRADING_WRITE_SURFACE_BANS,
  BARE_RN_IMAGE_BAN,
  BARE_RN_LIST_BAN,
  HAPTICS_SINGLE_DOOR_BAN,
  GORHOM_RETIRED_BAN,
  TRUE_SHEET_SINGLE_DOOR_BAN,
  ...ICON_SINGLE_DOOR_BANS,
  ...KV_STORE_SINGLE_DOOR_BANS,
  SWIFT_UI_HOST_SINGLE_DOOR_BAN,
];

// no-restricted-syntax 块（flat config 同 key 后者整体替换前者，分块会互相覆盖）。
const MATH_FLOAT_SELECTOR = {
  selector:
    "CallExpression[callee.object.name='Math'][callee.property.name=/^(ceil|floor|round)$/]",
  message:
    "金融取整禁 Math.ceil/floor/round：浮点漂移。改 BigNumber.toFixed(p, ROUND_CEIL/FLOOR/HALF_UP)。",
};

// Hermes（RN 引擎）至今不实现 ES2023 change-array-by-copy。两壳共享同一内核，浏览器上跑得好好的
// `.toSorted()` 在原生 App 里是运行时 TypeError——且多半只表现为「某个 React Query 恒 error、某个列表恒空」，
// 不崩屏、不报错，极难归因（实测：Order 读模型的 toSorted 让 mobile 挂单页恒空）。故在共享内核层禁用，
// 改用 `[...arr].sort(...)`（或对已经是新数组的 map/filter 结果直接 `.sort()`）。
const HERMES_UNSUPPORTED_ARRAY_SELECTORS = ["toSorted", "toReversed", "toSpliced"].map(
  (method) => ({
    selector: `CallExpression[callee.property.name='${method}']`,
    message: `禁 Array.prototype.${method}：Hermes（apps/mobile 的 JS 引擎）不实现 ES2023 change-array-by-copy，共享内核用了它在原生壳里会运行时抛错。改 [...arr].sort(...) / 对 map|filter 产出的新数组直接 .sort(...)。`,
  }),
);

// context 包非测试文件通配：罩住 domain/application/infrastructure + src/ 根的 domain 文件
// （如 TradingSigner.ts）。ui/ 层已随 ADR-0049 全数退役（JSX 回壳），headless/ 层的 react 豁免
// 由各规则块自行 ignore（见铁律 1）。
// 导出供 scripts/quote-format-gate-baseline.mjs 复用：baseline 棘轮要按**与 lint 完全同一份**
// 的罩面算「当前状态」，两处各写一份必然漂移（漂了就是 baseline 假绿）。
export const NON_UI_IGNORES = ["**/*.test.{ts,tsx}", "**/tests/**"];

// 金融算术层 scope：features context 非 ui 层 + trading-kernel（滑点 / TWAP / chase 算术）。不含 shared-kernel（money/ 是 BN 原语家，边界处可能需裸转换）。
// export 供 scripts/arch-glob-coverage.mjs 做空集断言（ADR-0007 Addendum #2），避免探针自行硬编码 glob 二次漂移。
// `@sigla/market-selector` 同列：排序指标经 `toSelectorMetrics` 降为 `number | null` 是「仅排序比较」放行
// （ADR-0151 决策 2：不展示、不进下游金融计算、不持久化）；除此之外它照样不得拿 number 做金融算术。
export const FINANCIAL_LAYER_FILES = [
  "contexts/*/src/**/*.{ts,tsx}",
  "packages/trading-kernel/src/**/*.{ts,tsx}",
  "packages/market-selector/src/**/*.{ts,tsx}",
];

// 策略引擎**信号层**（ADR-0226）：策略脚本 DSL 运行时与 `ta.*` 指标库，全程 JS number——产出只是「交不交易、交易多少」的
// 决定，不成为账务金额；金额进账本只经 `contexts/strategy/src/domain/ledger/bridge.ts` 一个换算口。故这里放开金融浮点 /
// Math 取整两组选择器（block 11a），同目录之外（含 strategy 的账本层）照常受铁律 3 约束。
// 具名导出供 arch-glob-coverage 做空集断言：目录一搬走例外就静默失效，账本层却可能被误挪进来。
export const STRATEGY_SIGNAL_LAYER_FILES = ["contexts/strategy/src/domain/signal/**/*.ts"];

// 装配层（package by feature 目录纪律作用面）。具名导出供 arch-glob-coverage 做空集断言——
// 万一 pages/ 或 screens/ 被重命名，规则会静默变成空集（2026-06-07 packages/→features/
// 迁移就这么让 glob 死了数月无人发现），故纳入关键 glob。
export const ASSEMBLY_LAYER_FILES = [
  "apps/web/src/pages/**/*.{ts,tsx}",
  "apps/mobile/src/screens/**/*.{ts,tsx}",
];

// 桌面执行器目录（SIGLA-2248，ADR-0265 §1）：禁 `fs` 读写与 `child_process`。具名导出供 arch-rule-fixtures 造样本。
export const DESKTOP_EXECUTOR_FILES = "apps/desktop/src/executor/**/*.ts";
const DESKTOP_EXECUTOR_BANNED_MODULES = [
  "fs",
  "node:fs",
  "fs/promises",
  "node:fs/promises",
  "child_process",
  "node:child_process",
];
const DESKTOP_EXECUTOR_BAN_MESSAGE =
  "执行器目录禁用 fs 与 child_process（ADR-0265 §1）：执行器不碰模型给的路径或命令。文件读写与命令走沙箱启动器（另起 Seatbelt 子进程）；执行器自己要落盘的东西经 MessagePort 交给 main。";

// 服务端运行时 scope（ADR-0083 D4）：Worker 代码面。只准吃 `@sigla/*/server` 门、禁 React（见 block 12a）。
// 具名导出供 arch-glob-coverage 做空集断言——本 glob 天生会漂移（ADR-0083 D1 把 `apps/web/worker/**`
// 搬成 `apps/server/src/**`，D9 删掉了前者），搬完忘改这里 = 规则静默失活，正是该探针存在的失败模式。
// `apps/web/worker.ts` 单列：它是 web 壳里唯一的 Worker 代码面（只做 `/` → `/landing/` 的
// rewrite，ADR-0098 D5），同样必须 React-free、同样只准吃 `/server` 门。
// `apps/bot/src/**`：Sigla Bot 的独立 Worker（SIGLA-1649 / ADR-0187 §2.7），壳未建时先按 glob 预埋——
// 空集探针对它按「目录存在才断言非空」处理（见 arch-glob-coverage 的 PREPLANTED_GLOBS）。
// `apps/strategy/src/**`：策略脚本的独立 Worker（ADR-0227，SIGLA-1869），同纪律。
// `apps/execution/src/**`：交易执行环境的独立 Worker（ADR-0320 §1，SIG-88），同纪律。
// `apps/turbo-cache/src/**`：turbo 远程缓存 Worker（ADR-0316 §4，SIG-96），同纪律。
// `tooling/server-gate-probe/src/**`：只吃三道 `/server` 门的 bundle 探针 Worker（SIGLA-1651），同纪律。
export const SERVER_RUNTIME_FILES = [
  "apps/server/src/**/*.{ts,tsx}",
  "apps/bot/src/**/*.{ts,tsx}",
  "apps/strategy/src/**/*.{ts,tsx}",
  "apps/execution/src/**/*.{ts,tsx}",
  "apps/turbo-cache/src/**/*.{ts,tsx}",
  "apps/web/worker.ts",
  "tooling/server-gate-probe/src/**/*.ts",
];

// 钱包托管判别式纪律 scope（#108）：两壳 + 内核全部源码——`SessionWallet` 经 `.` 门发布给所有消费方，
// 裸读 `custody` / 写回退役托管词汇在哪都是同一件坏事，故不按层收窄。
// 具名导出供 arch-glob-coverage 做空集断言（`apps/*/src` 这种通配天生会随壳增减漂移）。
// `apps/mobile/app/**` 单列：expo-router 的路由桶在 `src/` 之外，是真·壳源码（20+ 个 .tsx），
// 漏了它两条闸在整个 mobile 路由层是哑的，而空集探针永远发现不了（`apps/*/src` 那条恒非空）。
export const WALLET_CUSTODY_FILES = [
  "apps/*/src/**/*.{ts,tsx}",
  "apps/mobile/app/**/*.{ts,tsx}",
  "contexts/*/src/**/*.{ts,tsx}",
  "packages/*/src/**/*.{ts,tsx}",
];

// ID 生成库单门闸 scope（SIGLA-1931，决策 SIGLA-1926 约定 4 / 9）：两壳 + context + 横向包全部源码，
// **含测试**（测试里 `import { v4 } from "uuid"` 造 ID 同样是绕开 `newUlid()`，夹具该用 kernel 的真实现）。
// `packages/*/src` 罩住 shared-kernel 自身，由规则默认白名单放行（判据与规则同住 `tooling/eslint-rules/no-direct-id-lib.mjs`）。
// `apps/mobile/app/**` 单列同 WALLET_CUSTODY_FILES 的理由（expo-router 路由桶在 `src/` 之外）。
// 具名导出供 arch-glob-coverage 做空集断言。
export const ID_LIB_GATE_FILES = [
  "apps/*/src/**/*.{ts,tsx}",
  "apps/mobile/app/**/*.{ts,tsx}",
  "contexts/*/src/**/*.{ts,tsx}",
  "packages/*/src/**/*.{ts,tsx}",
];

// Sentry SDK 接线闸 scope（ADR-0317 §3，SIG-55）：同 ID_LIB_GATE_FILES 的全部运行时源码（含测试——测试里直接 init
// 真 SDK 同样绕开了 buildSentryOptions，接线测试一律经 `@sigla/observability/testing`）。白名单（observability 包本身、
// 各壳 `src/platform/observability/sentry.ts`）写在规则里。具名导出供 arch-glob-coverage 做空集断言。
export const SENTRY_IMPORT_FENCE_FILES = ID_LIB_GATE_FILES;

// 壳测试禁 mock context 包根 scope（ADR-0323 §5，SIG-104）：`apps/**` 全部 TS 源——`vi.mock` 只在测试期生效，
// 测试 helper（`*.fixture.tsx` 之类）不按文件名切。具名导出供 scripts/arch-root-gate.mjs 用同一份罩面算棘轮。
export const SHELL_CONTEXT_ROOT_MOCK_FILES = ["apps/**/*.{ts,tsx,mts,cts}"];

// 金额舍位手搓闸 scope（SIGLA-735 / ADR-0132 决策 5）：两壳全域 + context 非 domain 层。
// `apps/**` 不收窄到 `src/`——expo-router 的 `apps/mobile/app/**`、`apps/web/e2e/**` 都在 src 之外，
// 前者是真·壳源码（漏了闸在整个 mobile 路由层是哑的），后者按 ADR 走白名单豁免而非 glob 外挂
// （白名单集中在规则里一处，才说得清「为什么这里可以手搓」）。
// `contexts/*/src/domain/**` 同理：它在 glob 里，由规则白名单放行——domain 是合法金融算术层。
// 具名导出供 arch-glob-coverage 做空集断言（ADR-0007 Addendum #2）。
export const QUOTE_FORMAT_GATE_FILES = ["apps/**/*.{ts,tsx}", "contexts/*/src/**/*.{ts,tsx}"];

export const WALLET_ERROR_SHAPE_FILES = [
  "apps/*/src/**/*.{ts,tsx}",
  "apps/mobile/app/**/*.{ts,tsx}",
];

// screens 不得自判身份纪律 scope（SIGLA-824）：只收窄到 mobile 的 screens/** ——这是「屏自己判身份」
// 塌陷唯一发生的层（web 无此模式，mobile 的 platform/auth 本身就是白名单，不需要再被自己的闸盯）。
// 具名导出供 arch-glob-coverage 做空集断言（ADR-0007 Addendum #2）。
export const SCREEN_IDENTITY_GATE_FILES = ["apps/mobile/src/screens/**/*.{ts,tsx}"];

// 选择器语义包边界 scope（ADR-0142 §2）：只准依赖 `@sigla/shared-kernel`，不 import 任何 context / 壳 / React。
// 具名导出供 arch-glob-coverage 做空集断言（ADR-0007 Addendum #2）。
export const MARKET_SELECTOR_PACKAGE_FILES = ["packages/market-selector/src/**/*.{ts,tsx}"];
// 会话 store 横向包（ADR-0237；待发送队列与分区字段见 ADR-0252 第 17 条）：React-free、不依赖任何 context——连接器 / 副本端口 / 摘要由 bot 与 social 各自注入。
export const CONVERSATION_STORE_PACKAGE_FILES = ["packages/conversation-store/src/**/*.ts"];
// 统一消息视图横向包（ADR-0365 §1）：React-free、不依赖任何 context / 包——bot 与 social 各自投影，两壳统一界面只认它。
export const CHAT_KERNEL_PACKAGE_FILES = ["packages/chat-kernel/src/**/*.ts"];

// 铁律 React-free 层 scope：features context 非 ui 层 + shared-kernel / trading-kernel 全包（kernel 无 ui 层，技术核必须 React-free）。
export const REACT_FREE_LAYER_FILES = [
  "packages/shared-kernel/src/**/*.{ts,tsx}",
  "packages/trading-kernel/src/**/*.{ts,tsx}",
  "contexts/*/src/**/*.{ts,tsx}",
];

// beta `@polymarket/client` 风险分层（ADR-0067 决策 3 / ADR-0068；目录名由 ADR-0082 **部分** supersede
// ——`setup/` → `secure-client/`，**分层本身一字未改**）：beta 包只准出现在
// `contexts/prediction/src/infrastructure/secure-client/`——它的失败模式被关在「与用户钱包的可写会话」里，
// 永远碰不到「签错一笔单」（订单热路径吃 stable 的 clob-client-v2）。
// 别处 import 即 error（该目录由紧邻的 re-allow 块豁免，见 block 13 后）。
const BETA_SDK_IMPORT_BAN = {
  group: ["@polymarket/client", "@polymarket/client/*"],
  message:
    "beta @polymarket/client 只准在 contexts/prediction/src/infrastructure/secure-client/（ADR-0067 决策 3 风险分层：beta 失败模式关在钱包写会话、不碰订单签名）。",
};
// block 13 的 React-free 层两条既有 ban（secure-client re-allow 块要原样重列，避免 no-restricted-imports 覆盖丢规则）。
const REACT_FREE_IMPORT_BANS = [
  {
    group: ["react", "react-dom", "react/*", "react-dom/*"],
    message:
      "context 包的 domain/application/infrastructure 三层（含 src 根）必须 React-free（ADR-0007 铁律）。React 只准进 ui/ 与 headless/（ADR-0049）。金融核纯净度不因 UI 进包而妥协。",
  },
  {
    group: ["@sigla/*/src/*"],
    message: "跨 context 只能 import 对方包的 published index（ADR-0007），禁深入其 src 内部。",
  },
];

/**
 * headless 层（平台中立 React 层）的 import 禁列。抽成常量是因为 `headless/actions/` 需要一个
 * re-allow 块放行折叠工厂，而 flat config 同 key 后者整体替换前者 ⇒ 那个块必须原样重列这几条。
 */
const HEADLESS_LAYER_IMPORT_BANS = [
  {
    group: ["@sigla/*/src/*"],
    message: "跨 context 只能 import 对方包的 published index（ADR-0007），禁深入其 src 内部。",
  },
  {
    // i18n 统一走 Lingui（ADR-0012/0020）：context ui 文案用 @lingui/react/macro 的
    // <Trans>/useLingui。react-intl 依赖已彻底移除（ADR-0020），import 必解析失败；
    // 本规则为防复活的二道闸（lint 层提示，先于 module-not-found 报错）。
    group: ["react-intl"],
    message:
      "react-intl 已移除（ADR-0020）：i18n 用 Lingui，从 @lingui/react/macro import <Trans>/useLingui。",
  },
  {
    group: ["react-dom", "react-dom/*"],
    message:
      "headless/ 是平台中立 React 层，禁 react-dom（web 专属，会污染 mobile 打包）——只能进 ui/（web 专属子路径）（ADR-0049 决策7）。",
  },
  // headless 也禁 beta @polymarket/client——它只准进 infrastructure/secure-client/（ADR-0067 决策 3）。
  BETA_SDK_IMPORT_BAN,
];

// UI 原语硬规则：app/feature UI 禁手写 uikit 已覆盖的原生 HTML 原语，一律优先 @sigla/uikit。
// 只禁容器/原语标签，不禁 <td>/<tr>/<thead>（uikit <Table> 的 render API 本就要求返回裸 <td>）。
// 选择器只匹配小写内置元素（name='button'），<Button> 等组件不受影响。
// uikit 确无某原语时：// eslint-disable-next-line no-restricted-syntax -- 理由（require-description 已强制理由）。
const UIKIT_RAW_TAG_SELECTORS = ["table", "button", "input", "select", "dialog", "textarea"].map(
  (tag) => ({
    selector: `JSXOpeningElement[name.name='${tag}']`,
    message: `禁手写原生 <${tag}>。先 \`ls packages/uikit/src/ui/\` 查清单，用 @sigla/uikit/ui/* 对应组件（如 ui/${tag}）。uikit 确无此原语时 eslint-disable + 写理由。详见 CLAUDE.md §uikit。`,
  }),
);

// mockup 还原契约（ADR-0061）：inline style 里禁**直接**写死颜色字面量（`#hex`/`rgb(a)`/`hsl(a)`，
// 大小写不敏感）——颜色全程走 Tailwind 语义类/theme token。`(?<!\()` 反向断言排掉 `url(#id)` 的 SVG
// 引用误报（#a1b2c3 形 id）。这是**高频 80% 场景**的机器闸，不是完备色闸——刻意不追以下残留（交
// ADR-0061 §2 人工验收 + review）：① 命名色（`crimson`/`white`，CSS 148 个列不全且噪音大）；
// ② 经 `T.*` 对象间接的 hex（`const T={x:"#0e0e10"}` + `style={{c:T.x}}`，值是 MemberExpression、
// hex 在对象声明里；要抓须拦「任意 hex 字面量」会误伤图表/theme 常量、打碎零误报）；③ px/尺寸（动态
// 用途多）；④ 模板串/变量拼接（动态放行）。`(?!\s*var)` 放行 `hsl(var(--token))`/`rgba(var(...))`
// （用 CSS 变量 = token 引用，非写死）。真·一次性特例 eslint-disable + 理由。
const INLINE_STYLE_COLOR_SELECTOR = {
  selector:
    "JSXAttribute[name.name='style'] Literal[value=/(?<!\\()#[0-9a-fA-F]{3,8}|rgba?\\((?!\\s*var)|hsla?\\((?!\\s*var)/i]",
  message:
    "禁在 inline style 写死颜色（ADR-0061 mockup 还原契约）。颜色走 Tailwind 语义类（bg-card / text-muted-foreground / text-long），别把 mockup 的 T.*/hex 端进壳。theme.css 确无对应 token 时按 token-migration-map §3 扩展命名空间 token；真·一次性特例 eslint-disable + 理由。",
};

// mockup 还原契约（ADR-0061）：className 里禁 Tailwind **arbitrary value 写死颜色**（`bg-[#hex]`/
// `shadow-[…rgba…]`/`text-[hsl…]` 等）。这是本仓库真正的颜色泄漏向量——房规是 Tailwind，mockup 的
// 硬编码色/阴影泄漏时以 arbitrary value 溜进 className（非 inline style）。只匹配「色属性前缀 + 括号内
// 含颜色字面量」，故 `w-[500px]`/`rounded-[18px]`/`max-w-[calc(...)]` 等非色 arbitrary value 天然放行。
// 语义 utility（`shadow-overlay`/`shadow-modal`/`bg-card`）无方括号 → 放行；`(?!\s*var)` 放行
// `shadow-[…hsl(var(--sidebar-border))…]` 这类 token 包裹（shadcn 1px 边框阴影惯用法）。特例 eslint-disable + 理由。
const TW_ARBITRARY_COLOR_SELECTOR = {
  selector:
    "Literal[value=/(?:bg|text|border|shadow|ring|from|to|via|fill|stroke|outline|decoration|caret|accent|divide|placeholder)-\\[[^\\]]*(?:#[0-9a-fA-F]{3,8}|rgba?\\((?!\\s*var)|hsla?\\((?!\\s*var))/i]",
  message:
    "禁在 className 用 Tailwind arbitrary value 写死颜色（ADR-0061 mockup 还原契约）。用语义 utility：阴影→shadow-overlay（浮层）/ shadow-modal（弹窗），颜色→bg-card / text-muted-foreground / text-long。theme.css 确无对应 token 时按 token-migration-map §3 扩展命名空间 token（如新增 shadow-* 档）；真·一次性特例 eslint-disable + 理由。",
};

// mockup 还原契约（ADR-0061）：className 里禁 Tailwind **内置调色板色阶**（`text-emerald-500`/
// `bg-blue-500`/`ring-red-500` 等）——它们是 Tailwind 裸色阶，**不是**咱的语义 token，绕过设计系统。
// 尤其买卖色必走 `text-long`/`text-short`（交易涨跌专属 token），错误态走 `ring-destructive`。
// 匹配「色属性前缀 + 调色板名 + 色阶数字」；`/opacity` 变体（`fill-long/30`）随前缀命中。合法例外
// （如收藏星金黄无 token）eslint-disable + 理由。
const TW_PALETTE_COLOR_SELECTOR = {
  selector:
    "Literal[value=/\\b(?:bg|text|border|ring|from|to|via|fill|stroke|outline|decoration|divide|placeholder|caret|accent)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-[0-9]{2,3}\\b/]",
  message:
    "禁用 Tailwind 内置调色板色阶（ADR-0061 mockup 还原契约）——它不是咱的语义 token，绕过设计系统。买卖色→text-long / text-short；错误态→ring-destructive / text-destructive；中性→bg-muted / text-muted-foreground / bg-border。合法例外（无对应 token）eslint-disable + 理由。",
};

// 浮层契约（ADR-0128）：禁在调用点给浮层 `*Content` 传**面色 / 圆角 / 内距 / 层级**类——这四项由
// `overlayContentVariants`（`packages/uikit/src/lib/overlay-shell.ts`）一处定义，调用点补一遍就是
// 「组件没给契约 → 现场硬编码」的复发（本 ADR 清掉的存量正是 6 处 `z-[90]` + `rounded-[10px] border-0 p-1.5`
// 这类）。**宽度放行**（`w-52`/`min-w-[260px]`/`w-(--radix-*-trigger-width)`）：多宽是调用点的合法关切。
// 内距真要变 → 用 `variant`（menu / panel / bare），不是传 `p-*`。
// 只罩 `*Content`（浮层根），不罩 item——行级微调（`font-mono`/`pl-2`）仍属调用点自由。
// `(?:[a-z0-9.-]+:)*` 必须有：Tailwind 变体前缀（`max-md:rounded-none`/`dark:bg-popover`/`sm:p-4`）
// 否则一加前缀就从闸底下溜过去，而那恰恰是「响应式时偷偷改契约」的最高频写法。
const OVERLAY_CONTENT_STYLE_SELECTOR = {
  selector:
    "JSXOpeningElement[name.name=/(Popover|DropdownMenu|DropdownMenuSub|Select|ContextMenu|ContextMenuSub|Menubar|MenubarSub|HoverCard|NavigationMenu)Content$/] JSXAttribute[name.name='className'] Literal[value=/(^|\\s)(?:[a-z0-9.-]+:)*(bg-(popover|card)|text-popover-foreground|shadow-(overlay|modal)|border-(border|overlay-ring|0)|rounded(-|\\s|$)|p-[0-9]|px-[0-9]|py-[0-9]|z-)/]",
  message:
    '禁在调用点给浮层 *Content 传面色/圆角/内距/层级类（ADR-0128 浮层契约）。这四项归 overlayContentVariants 一处管：内距改档用 variant="menu|panel|bare"，层级走 --z-overlay 刻度（已恒高于 --z-modal，弹窗内浮层不需要再加塞 z-[90]）。宽度类照常传。真·一次性特例 eslint-disable + 理由。',
};

// 弹窗宽度档位（ADR-0166）：禁在调用点给 `*DialogContent` 传宽度类（`max-w-*` / `min-w-*` / `w-*`）——
// 桌面宽度只认 uikit `DialogContent` 的 `size="default|lg|xl"`（480 / 560 / 720）与 `AlertDialogContent`
// 的 `size="default|sm"`。存量曾散成 9 档手写宽度（384~720），默认 360 又把 label/地址挤到折行，本闸防回潮。
// 与 ADR-0128 浮层闸相反：浮层宽度是调用点关切（跟随 trigger），弹窗宽度是设计系统关切。
// `(?:[a-z0-9.-]+:)*` 同上，罩住 `sm:`/`md:` 前缀写法。合法例外（prediction 走 Polymarket 稿、移动端专属弹窗）eslint-disable + 理由。
const DIALOG_CONTENT_WIDTH_SELECTOR = {
  selector:
    "JSXOpeningElement[name.name=/DialogContent$/] JSXAttribute[name.name='className'] Literal[value=/(^|\\s)(?:[a-z0-9.-]+:)*(max-w-|min-w-|w-)/]",
  message:
    '禁在调用点给 *DialogContent 传宽度类（ADR-0166 弹窗宽度档位）。用 size 档位：DialogContent size="default"（480，默认）| "lg"（560，多列/分享卡）| "xl"（720，宽表格）；AlertDialogContent size="default" | "sm"。真·例外 eslint-disable + 理由。',
};

// className 拼接硬规则：JSX className 里禁模板字符串，必须用 cn()（@sigla/uikit/lib/utils）。
// cn() 内置 tailwind-merge，能正确处理 Tailwind 类名冲突（模板字符串做不到）。
const CLASSNAME_TEMPLATE_SELECTOR = {
  selector: "JSXAttribute[name.name='className'] > JSXExpressionContainer > TemplateLiteral",
  message:
    "className 条件拼接禁模板字符串。改用 cn()（import { cn } from '@sigla/uikit/lib/utils'）：cn('base', condition && 'active')。cn() 内置 tailwind-merge，可正确合并冲突类名。",
};

// 中文字面量硬规则（ADR-0059）：禁在字符串字面量 / 模板串 / JSX 文本里硬编码中文——用户可见文案
// 一律走 Lingui 英文源（<Trans> / i18n._(msg`…`)），zh 经 .po 翻译。这是「英文选了还显中文」根因
// bug 的根治闸（字面量位置对 <Trans>/extract 隐形）。合法中文（语言自名字典 / dev 诊断 /
// mobile 裸中文——mobile 已整体豁免）用 `// eslint-disable-next-line no-restricted-syntax -- 理由`
// 显式放行（require-description 已强制写理由）。locale-aware SEO head 不在此列：server-reachable
// `<head>` 吃不到 client-only Lingui，由 `LOCALE_SEO_HEAD_FILES` 整块拿掉这三条选择器（SIGLA-1533），
// 不再逐行 disable。注释里的中文不受影响（ESLint 不 lint 注释文本）。作用域：apps/web + contexts +
// widgets；apps/mobile 整体豁免（裸中文设计）。
const CJK_HAN_RANGE = "[\\u4e00-\\u9fff]";
const CJK_LITERAL_SELECTORS = [
  {
    selector: `Literal[value=/${CJK_HAN_RANGE}/]`,
    message:
      "禁硬编码中文字面量（ADR-0059）：用户可见文案走 Lingui 英文源（<Trans> / i18n._(msg`…`)）；合法中文（语言自名 / dev 诊断）用 // eslint-disable-next-line no-restricted-syntax + 理由。locale route / tradeSeo 的 server-reachable head 已由配置豁免。",
  },
  {
    selector: `TemplateElement[value.raw=/${CJK_HAN_RANGE}/]`,
    message:
      "禁硬编码中文模板串（ADR-0059）：用户可见文案走 Lingui 英文源；合法中文（语言自名 / dev 诊断）用 // eslint-disable-next-line no-restricted-syntax + 理由。locale route / tradeSeo 的 server-reachable head 已由配置豁免。",
  },
  {
    selector: `JSXText[value=/${CJK_HAN_RANGE}/]`,
    message:
      "禁 JSX 里裸写中文文本（ADR-0059）：用 <Trans>English source</Trans>（@lingui/react/macro）。",
  },
];

// 11c 与 locale-SEO 块共用。flat config 同 key 后者整体替换前者，locale 块必须把非 CJK 选择器
// 原样带上——漏一条，那条就只在 `$locale` / tradeSeo 上失活。增删选择器只改这一份。
const WEB_UI_SYNTAX_SELECTORS = [
  USE_REQUEST_SELECTOR,
  CLASSNAME_TEMPLATE_SELECTOR,
  ...UIKIT_RAW_TAG_SELECTORS,
  INLINE_STYLE_COLOR_SELECTOR,
  TW_ARBITRARY_COLOR_SELECTOR,
  TW_PALETTE_COLOR_SELECTOR,
  OVERLAY_CONTENT_STYLE_SELECTOR,
  DIALOG_CONTENT_WIDTH_SELECTOR,
];

// server-reachable SEO head（SIGLA-1533）。`<head>` 在 prerender / SSR 跑，吃不到 client-only Lingui，
// 文案按 locale 写在路由模块和交易页 document-title。只豁免 CJK 三条，其它 no-restricted-syntax 照旧。
// 导出供 arch-glob-coverage 做空集断言：目录改名而这里没跟上时，探针红，而不是静默退回逐行 disable。
export const LOCALE_SEO_HEAD_FILES = [
  "apps/web/src/routes/$locale/**/*.{ts,tsx}",
  "apps/web/src/pages/trade/document-title/tradeSeo.ts",
];

export default tseslint.config(
  {
    ignores: [
      "**/dist",
      "apps/web/dist-desktop", // web build:desktop 产物（ADR-0210）
      "apps/web/dist-desktop-build", // build:desktop 的 vite 中间产物
      "apps/desktop/out", // electron-vite 产物（main / preload bundle）
      "**/node_modules",
      "**/.turbo",
      "**/.worktrees/**", // git worktree 检出（其他分支副本，由各自分支的 lint 管，不在主仓 lint）
      "**/coverage",
      "**/public",
      "**/*.min.js",
      // 第三方 vendored 代码（升级时整包替换，改无意义）
      "apps/web/src/assets/js/tradingview/**", // vendor JS bundle（升级时整包替换，改无意义）
      "packages/charting-library/vendor/**", // TradingView Charting Library vendor drop（整目录替换）
      "**/starkex-lib/**", // dYdX 开源 StarkEx 密码学库
      "**/charting_library*.js", // 保险网：tv 图表库各种打包产物
      "**/.claude/**", // claude skill 脚本，非产品代码
      "**/.pi/**", // pi agent harness（executor 定义 + extension），非产品代码，不进任何 tsconfig
      "**/.design-sync/**", // design-sync 工具态（converter config/fork/provider），非产品代码
      "design/**", // 设计稿只读镜像（canvas 单向拉取，ADR-0194），非产品代码
      "**/.ds-sync/**", // design-sync 打包工具态（package-build/validate/resync + node_modules），已 gitignore，非产品代码
      "**/ds-bundle/**", // design-sync 编译产物（_ds_bundle.js + _preview/*），已 gitignore，非产品代码
      "packages/typescript-sdk/examples/**", // demo 应用，不进 production bundle
      "apps/server/src/worker-configuration.d.ts", // Wrangler runtime 类型生成物
      "apps/bot/src/worker-configuration.d.ts", // Wrangler runtime 类型生成物
      "apps/strategy/src/worker-configuration.d.ts", // Wrangler runtime 类型生成物
      "apps/execution/src/worker-configuration.d.ts", // Wrangler runtime 类型生成物
      "apps/turbo-cache/src/worker-configuration.d.ts", // Wrangler runtime 类型生成物
      "contexts/notifications/src/domain/locales/**/messages.ts", // Lingui compile 生成物（推送文案，SIG-126 随推送域搬家）
      "apps/desktop/src/main/hardened-confirm/locales/**/messages.ts", // Lingui compile 生成物（加固确认窗文案）
      "**/routeTree.gen.ts", // TanStack Router 生成文件（含 file-level eslint-disable，不该 lint）
      "**/.expo/**", // Expo 生成产物（已 gitignore，含 file-level eslint-disable 的 router.d.ts，不该 lint）
      "**/src/locales/**/messages.js", // Lingui compile 生成物（已 gitignore，file-level eslint-disable 不该进入 baseline）
      // ── 已 gitignore 的构建/工具产物，非本仓源码（判据：被根或包级 .gitignore 排除、且可能落 .js/.mjs/.cjs/.ts 的生成目录）──
      "**/storybook-static/**", // Storybook 打包产物（build-storybook -o storybook-static，已 gitignore），跑过 build 就落一坨 sb-*/*.js，非本仓源码
      "apps/*/.wrangler/**", // Cloudflare wrangler 本地缓存/打包产物（web + server 两处，已 gitignore），非本仓源码
      "**/.tanstack/**", // TanStack Router 本地缓存（已 gitignore），非本仓源码
      "**/perf-reports/**", // web 性能报告产物（已 gitignore），非本仓源码
      "**/test-results/**", // Playwright 测试运行产物（已 gitignore），非本仓源码
      "**/playwright-report/**", // Playwright HTML 报告产物（已 gitignore），非本仓源码
      "**/blob-report/**", // Playwright blob 报告产物（已 gitignore），非本仓源码
      "**/.webpack-cache/**", // webpack 编译缓存（已 gitignore），非本仓源码
      "apps/mobile/ios/**", // RN 原生 iOS 工程目录（Expo prebuild 生成，已 gitignore），非本仓源码
      "apps/mobile/android/**", // RN 原生 Android 工程目录（Expo prebuild 生成，已 gitignore），非本仓源码
    ],
  },

  // 1) 基础：JS/TS recommended，全仓应用（含 mjs/cjs/js 配置脚本）
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2023,
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2023,
      },
    },
  },

  // 2) type-aware 基线：仅对 TS 文件启用 program 服务，开 recommendedTypeChecked
  //    Node 脚本 / cjs / 测试 / vendored 代码不参与 type-aware
  //    （测试 / vendored 不在主 tsconfig include 中，projectService 会报 "not found"）
  {
    extends: [...tseslint.configs.recommendedTypeChecked],
    files: ["**/*.{ts,tsx}"],
    ignores: [
      "apps/web/scripts/**",
      "apps/web/config/**",
      "**/*.cjs",
      "**/*.test.{ts,tsx}",
      "**/tests/**",
      "**/e2e/**",
      // 不在 tsconfig include 内的文件：fixtures / stories / config 文件
      "**/__fixtures__/**",
      "**/__mocks__/**",
      "**/stories/**",
      "**/*.stories.{ts,tsx}",
      "**/*.config.{ts,mts}",
      "**/vitest.config.{ts,mts}",
      "**/vitest.setup.{ts,mts}",
      "**/vite.config.{ts,mts}",
      "**/playwright.config.{ts,mts}",
      // @sigla/vitest-config 是测试工具包，不在任何 tsconfig include 内 → 排除 type-aware
      "tooling/vitest-config/**",
      "scripts/**/*.ts",
      // 包级 Node 脚本（如 contexts/*/scripts/*.ts）同样不在各包 src tsconfig 内 → 排除 type-aware
      "**/scripts/**/*.ts",
      "**/.storybook/**",
      "**/*.d.ts",
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // recommendedTypeChecked 原严重度（含 unsafe-* / no-floating-promises 等）
      ...typeCheckedTsRules(tseslint.configs.recommendedTypeChecked),
      // 存量 4 处未清，留 warn（不阻断）
      "@typescript-eslint/no-this-alias": "warn",
      // 与 verbatimModuleSyntax 配套：固定参数
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { fixStyle: "separate-type-imports", prefer: "type-imports" },
      ],
      "@typescript-eslint/no-import-type-side-effects": "error",
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true, allowNullish: true },
      ],
    },
  },

  // 4) 通用规则块：React 全家桶 + a11y + 项目硬规则
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      react,
      "jsx-a11y": jsxA11y,
      "@eslint-community/eslint-comments": eslintComments,
      "import-x": importX,
      "@tanstack/query": tanstackQuery,
    },
    settings: {
      react: { version: "detect" },
      "import-x/resolver": {
        // 显式列工作区根（apps/packages/features），避免 `*/*/` 误吞 .worktrees/*/tsconfig.json
        // （其他分支检出副本，其 tsconfig 含本分支已删的 stale project references → resolver 报错）
        typescript: {
          alwaysTryTypes: true,
          project: [
            "tsconfig.json",
            "apps/*/tsconfig.json",
            "packages/*/tsconfig.json",
            "tooling/*/tsconfig.json",
            "contexts/*/tsconfig.json",
          ],
        },
        node: true,
      },
    },
    rules: {
      // --- React Core ---
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      "react/jsx-uses-react": "off",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off", // 类型校验交给 TS

      // --- React Hooks ---
      ...reactHooks.configs.recommended.rules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      // v7 合并的 Rules of React 规则（原 react-compiler 同源），零存量直接 error
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/refs": "error",
      "react-hooks/preserve-manual-memoization": "error",
      "react-hooks/immutability": "error",
      "react-hooks/static-components": "error",
      "react-hooks/globals": "error",
      "react-hooks/purity": "error",
      "react-hooks/component-hook-factories": "error",

      // --- React Refresh ---
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],

      // --- Accessibility (a11y) ---
      ...jsxA11y.configs.recommended.rules,
      "jsx-a11y/click-events-have-key-events": "warn",
      "jsx-a11y/no-static-element-interactions": "warn",
      "jsx-a11y/label-has-associated-control": "off",
      "jsx-a11y/anchor-is-valid": "warn",

      // --- @tanstack/query ---
      ...tanstackQuery.configs.recommended.rules,
      "@tanstack/query/exhaustive-deps": "error",
      "@tanstack/query/no-rest-destructuring": "error",
      "@tanstack/query/stable-query-client": "error",
      "@tanstack/query/no-unstable-deps": "error",
      "@tanstack/query/infinite-query-property-order": "error",

      // --- import-x：monorepo 防腐 5 条 ---
      "import-x/no-cycle": ["error", { maxDepth: 1 }],
      "import-x/no-self-import": "error",
      "import-x/no-extraneous-dependencies": [
        "error",
        {
          devDependencies: [
            "**/*.test.{ts,tsx}",
            "**/*.stories.{ts,tsx}",
            "**/scripts/**",
            "**/config/**",
            "**/*.config.{ts,js,mjs,cjs}",
            "**/vitest.setup.{ts,mts}", // vitest setup 与 *.config.* 同属测试基建：合法消费 vitest devDep
            "**/eslint.config.mjs",
            "**/e2e/**", // Playwright E2E：合法消费测试 devDep（@playwright/test、wallet-mock 等）
            "**/testing/**", // 测试 helper 模块（RTL 自定义 render 等）：合法消费 @testing-library devDep
            "**/__fixtures__/**", // 测试夹具：只被测试 import（同 arch:agent-layering 不看 `__fixtures__/`），合法消费测试 devDep
            "tooling/vitest-config/**", // 共享 vitest 预设包本身即测试基建：合法消费 vitest / 插件 devDep
            "**/*.d.ts", // 环境类型声明：合法 reference 类型 devDep（ts-reset 等）
          ],
        },
      ],
      "import-x/no-relative-packages": "error",
      "import-x/no-useless-path-segments": "error",
      // named export 护栏：全仓禁 default export（可搜索性/重命名一致性/barrel 干净）。
      // 零存量、直接 error（清理已随本次落地）；框架/工具链硬要求 default 的 5 类文件
      // 由紧邻的 override 块豁免（见下「no-default-export 例外白名单」）。
      "import-x/no-default-export": "error",

      // --- General & TypeScript ---
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-debugger": "error",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          vars: "all",
          args: "after-used",
          ignoreRestSiblings: true,
          argsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": ["error", { fixToUnknown: true, ignoreRestArgs: true }],
      "@typescript-eslint/no-empty-function": "warn",
      "no-unused-expressions": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      "@typescript-eslint/no-empty-object-type": "warn",

      // --- eslint-comments：直接用 recommended preset，再 override 严格选项 ---
      ...eslintComments.configs.recommended.rules,
      "@eslint-community/eslint-comments/require-description": ["error", { ignore: [] }],
      "@eslint-community/eslint-comments/no-unlimited-disable": "error",
      "@eslint-community/eslint-comments/no-aggregating-enable": "error",
      "@eslint-community/eslint-comments/no-duplicate-disable": "error",
      "@eslint-community/eslint-comments/no-unused-disable": "error",
      "@eslint-community/eslint-comments/disable-enable-pair": "error",

      // --- 项目硬规则（机器化 react.md 反模式）---
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
          ],
        },
      ],
      "no-restricted-syntax": ["error", USE_REQUEST_SELECTOR],
      "max-lines": ["warn", { max: 500, skipBlankLines: true, skipComments: true }],
    },
  },

  // 4a') Electron 壳 apps/desktop：main/preload 由 electron-vite 全量内联，安装包零 node_modules；
  //      electron-builder 硬要求 `electron` 只能在 devDependencies，故整壳依赖都记 devDep（ADR-0210）。
  //      单开块而不是往上面 devDependencies glob 里加：那些 glob 按 eslint cwd 解析，`pnpm -F desktop lint` 下不命中。
  //      `.mjs` 同理：`appIdentity.mjs` 等打包配置既被 electron-builder 直接执行，也被 main 内联（SIGLA-2411）。
  {
    files: ["apps/desktop/**/*.{ts,mjs}"],
    rules: {
      "import-x/no-extraneous-dependencies": ["error", { devDependencies: true }],
    },
  },

  // 4a''') 运营台壳 apps/ops（ADR-0283 §2，SIGLA-2310）：只调同源 `/api/ops/v1/*`，运营用例在 context 的 `/server` 门、
  //       由 apps/server 承接。故本壳只准 import `@sigla/uikit` / `@sigla/widgets`，任何 context / kernel 包都是越界（把领域规则搬进了运营台）。
  {
    files: ["apps/ops/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios：运营台 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
          ],
          patterns: [
            {
              regex: "^@sigla/(?!(uikit|widgets)(/|$))",
              message:
                "apps/ops 只能 import @sigla/uikit / @sigla/widgets（ADR-0283 §2）：运营用例走 /api/ops/v1/*，领域规则在 contexts/* 的 /server 门、由 apps/server 承接。",
            },
          ],
        },
      ],
    },
  },

  // 4a'') 桌面执行器目录（ADR-0265 §1，规格 `docs/bot/desktop-node.md` §1，SIGLA-2248）：执行器跑在 utilityProcess 里、
  //      不进沙箱，**不碰模型给的路径或命令**——模型指定的文件读写与命令一律另起 Seatbelt 子进程（沙箱启动器，不在此目录）。
  //      故这里禁 `fs`（读写 API 的唯一来源）与 `child_process`（含 `require()` 形态）。捕获率由
  //      `scripts/arch-rule-fixtures.mjs` 的执行器样本守（违规必红、合规必绿）。
  {
    files: [DESKTOP_EXECUTOR_FILES],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
            ...DESKTOP_EXECUTOR_BANNED_MODULES.map((name) => ({
              name,
              message: DESKTOP_EXECUTOR_BAN_MESSAGE,
            })),
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        {
          selector: `CallExpression[callee.name='require'][arguments.0.value=/^(?:node:)?(?:fs|fs\\u002Fpromises|child_process)$/]`,
          message: DESKTOP_EXECUTOR_BAN_MESSAGE,
        },
      ],
    },
  },

  // 4b) no-default-export 例外白名单：以下 5 类由框架/工具链**硬要求** default export，
  //     非风格豁免——改 named 会直接护灭工具链，故对它们关掉 no-default-export：
  //       1. *.d.ts        —— 环境/vendor 类型声明，default 是模块契约
  //       2. *.stories.*   —— Storybook CSF：default = meta，named = story
  //       3. *.config.*    —— vite/vitest/tsup/playwright/metro/babel/app.config 等，工具按 default 读
  //       4. .storybook/** —— Storybook main/preview 配置同上
  //       5. apps/mobile/app/** —— Expo Router 文件路由：每个 route 文件必须 default export 组件
  //       6. e2e global-setup/teardown —— Playwright globalSetup/globalTeardown 须 default export 函数
  //       7. Cloudflare 模块 Worker 入口 —— 契约是 `export default`（Hono app）：
  //          `apps/server/src/index.ts`（ADR-0083 D1；旧 `apps/web/worker/index.ts` 已随 D9 删除）、
  //          `apps/bot/src/index.ts` + 其 `cloudflare:test` 的 server 替身 `apps/bot/tests/fakeServer.js`（ADR-0188）、
  //          `apps/strategy/src/index.ts` + 其 server 替身 `apps/strategy/tests/fakeServer.js`（ADR-0227）、
  //          `apps/execution/src/index.ts` + 其 server 替身 `apps/execution/tests/fakeServer.js`（ADR-0320，SIG-88）、
  //          `apps/turbo-cache/src/index.ts`（ADR-0316 §4）、
  //          `tooling/server-gate-probe/src/index.ts`（`/server` 门的 bundle / workerd 探针，SIGLA-1651）
  //     注：TanStack Router 路由文件导出的是 named `Route`，不占此豁免（无需列 apps/web routes）。
  {
    files: [
      "**/*.d.ts",
      "**/*.stories.{ts,tsx}",
      "**/*.config.{ts,mts,cts,js,mjs,cjs}",
      "**/.storybook/**/*.{ts,tsx}",
      "apps/mobile/app/**/*.{ts,tsx}",
      "**/e2e/**/global-setup.{ts,tsx}",
      "**/e2e/**/global-teardown.{ts,tsx}",
      "apps/server/src/index.ts",
      "apps/bot/src/index.ts",
      "apps/bot/tests/fakeServer.js",
      "apps/strategy/src/index.ts",
      "apps/strategy/tests/fakeServer.js",
      "apps/execution/src/index.ts",
      "apps/execution/tests/fakeServer.js",
      "apps/turbo-cache/src/index.ts",
      "apps/web/worker.ts",
      "tooling/server-gate-probe/src/index.ts",
    ],
    rules: {
      "import-x/no-default-export": "off",
    },
  },

  // 5b) motion seam 强制（ADR-0022 / ADR-0246）：全站动画唯一出口是 @sigla/uikit/motion seam。
  //     全仓兜底在 scripts/arch-motion-seam.mjs（只许 uikit 声明 motion + 源码只许 seam import）；
  //     不写成全局 ESLint 块，因为后面按目录的 no-restricted-imports 块会整条覆盖它。
  //     此块让 uikit 包内部在编辑器里就红——除 seam 自身（src/motion/**）外，禁直接 import。
  {
    files: ["packages/uikit/src/**/*.{ts,tsx}"],
    ignores: ["packages/uikit/src/motion/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "motion",
              message:
                "禁直接 import motion；全站动画走 @sigla/uikit/motion seam（ADR-0022），seam 内部除外。",
            },
            {
              name: "motion/react",
              message:
                "禁直接 import motion/react；全站动画走 @sigla/uikit/motion seam（ADR-0022），seam 内部除外。",
            },
            {
              name: "framer-motion",
              message:
                "framer-motion 已更名 motion；全站动画走 @sigla/uikit/motion seam（ADR-0022）。",
            },
          ],
        },
      ],
    },
  },

  // 6) Node 构建脚本 / 配置：CommonJS / 老式写法，关掉严格注释和 type-aware（已在上面 ignore）
  {
    files: [
      "apps/web/scripts/**/*.{js,mjs}",
      "apps/web/config/**/*.js",
      "**/*.cjs",
      "scripts/**/*.{js,mjs}",
    ],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-var-requires": "off",
      "@eslint-community/eslint-comments/require-description": "off",
      "@eslint-community/eslint-comments/no-unlimited-disable": "off",
      // 构建脚本整文件 file-level disable 是正常写法，无需配对 enable
      "@eslint-community/eslint-comments/disable-enable-pair": "off",
      "no-unsafe-optional-chaining": "off",
      "no-prototype-builtins": "off",
      "import-x/no-extraneous-dependencies": "off",
    },
  },

  // 7) Storybook stories：用 eslint-plugin-storybook 的 recommended，并放宽 hook 规则
  {
    extends: [...storybook.configs["flat/recommended"]],
    files: ["**/*.stories.{ts,tsx}", "**/.storybook/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
      "react/no-unescaped-entities": "off",
      "import-x/no-extraneous-dependencies": "off",
      "storybook/no-renderer-packages": "error",
      "storybook/story-exports": "error",
      // monorepo 下规则误把 addon 当未安装（实际在 packages/uikit/package.json），降 warn
      "storybook/no-uninstalled-addons": "warn",
    },
  },

  // 7b) .storybook 配置文件（main/preview）不是 story，story-exports 误报，关掉
  {
    files: ["**/.storybook/**/*.{ts,tsx}"],
    rules: {
      "storybook/story-exports": "off",
    },
  },

  // 11) 金融算术硬规则覆盖块（Number()*乘除 + Math.ceil/floor/round 合并到同一 no-restricted-syntax）
  //     scope：features context 非 ui 层（金融计算真家）。
  //     与 11c uikit 块 disjoint（uikit 只罩 apps/web + features ui），避免 flat config 同 key 互相覆盖。
  {
    files: FINANCIAL_LAYER_FILES,
    ignores: NON_UI_IGNORES,
    rules: {
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        ...FINANCIAL_FLOAT_SELECTORS,
        MATH_FLOAT_SELECTOR,
        ...HERMES_UNSUPPORTED_ARRAY_SELECTORS,
        ...CJK_LITERAL_SELECTORS,
      ],
    },
  },
  // 11a) 策略引擎信号层的金融算术例外（ADR-0226 第 4 条）：必须排在 block 11 之后——本块整体替换 11 对同一批文件的
  //      no-restricted-syntax，只去掉 FINANCIAL_FLOAT_SELECTORS 与 MATH_FLOAT_SELECTOR，其余选择器原样重列。
  //      白名单登记在 coding-standards 的 financial-arithmetic.md「例外」。
  {
    files: STRATEGY_SIGNAL_LAYER_FILES,
    ignores: NON_UI_IGNORES,
    rules: {
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        ...HERMES_UNSUPPORTED_ARRAY_SELECTORS,
        ...CJK_LITERAL_SELECTORS,
      ],
    },
  },
  // 11c) UI 原语硬规则：app/feature UI 优先 @sigla/uikit，禁手写其已覆盖的原生 HTML 原语
  //      flat config 同 key 后者整体替换前者，故重列 USE_REQUEST_SELECTOR 免丢 ahooks 禁用
  //      scope：apps/web 全部 + widgets（uikit 原语只出现在 JSX，JSX 已全数在壳内；与 11 金融块 disjoint）
  {
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/widgets/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**", "**/*.stories.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...WEB_UI_SYNTAX_SELECTORS, ...CJK_LITERAL_SELECTORS],
    },
  },

  // 11c-locale) locale-aware SEO head（ADR-0059 的合法中文，SIGLA-1533）。
  // 必须排在 11c 之后：本块整体替换 11c 对同一批文件的 no-restricted-syntax，只少 CJK 三条。
  // 罩面不要扩到整个 routes/ 或 pages/trade——那些文件里的中文仍是用户可见文案，该报错。
  {
    files: LOCALE_SEO_HEAD_FILES,
    rules: {
      "no-restricted-syntax": ["error", ...WEB_UI_SYNTAX_SELECTORS],
    },
  },

  // 11d) mockup 还原契约的三条色探针也罩 uikit 本体（ADR-0061）——设计系统组件同样禁写死颜色/裸调色板。
  //      单独一块（不并进 11c）：uikit 定义原语本体，**不能**套 UIKIT_RAW_TAG_SELECTORS（否则 button.tsx
  //      的 <button> 自我告警）。files 与 11c disjoint（uikit/src vs apps/web+widgets），无 flat-config 互覆盖；
  //      但须重列 USE_REQUEST_SELECTOR——本块整体替换 block 5(全局)对 uikit/src 的 no-restricted-syntax，漏列即丢。
  {
    files: ["packages/uikit/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**", "**/*.stories.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        INLINE_STYLE_COLOR_SELECTOR,
        TW_ARBITRARY_COLOR_SELECTOR,
        TW_PALETTE_COLOR_SELECTOR,
      ],
    },
  },

  // 12) apps/web 跨 context 边界：薄壳是最大跨 context 消费方（拼页），只能 import 对方 published index，
  //     禁深入 context 包 src 内部（绕过 index）。镜像 13 的 deep-import 铁律到消费侧。
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          // 重列 axios：flat config 同 key 后者整体替换前者，否则丢掉 block 4 的 axios 禁用
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
            ...TRADING_WRITE_SURFACE_BANS,
          ],
          patterns: [
            {
              group: ["@sigla/*/src/*"],
              message:
                "apps/web 是薄壳，跨 context 只能 import 对方包的 published index（ADR-0007 / ADR-0010），禁深入其 src 内部。",
            },
          ],
        },
      ],
    },
  },

  // 12m) apps/mobile **整包**底座（SIGLA-684 缺口 2）：ADR-0157（bottom-tabs 禁令保留）· ADR-0123（裸 RN Image
  //      + Animated.Image）· ADR-0124（裸 RN 列表 + flash-list 单门）这几条是「壳级不变量」，
  //      与文件住在哪个子目录无关。此前它们只挂 `src/**`（12b）与 `app/**`（曾经的 12c）两桶，
  //      `__mocks__/` · `webview-src/` · `index.js` · 根配置 · `src/**` 的测试文件全在罩面外。
  //
  //      🔑 为什么是「底座 + 后面几块各自加码」而不是「一块罩全」：flat config 同 rule key **后者整体
  //      替换前者**。本块放在 12b / 12b-door **之前**，那两块的禁列各自更全（写面禁列 /
  //      deep-import 禁列），后置即原样生效、一条不丢；本块只负责**它们罩不到的那些文件**。
  //      故本块的 paths / patterns 必须是那两块的**公共子集**，不能含只属于 src 的写面禁列。
  //      🔒 这个顺序是刚性的，机器闸在 `scripts/arch-rule-fixtures.mjs` 的 mobile 那一节：断言
  //      「`src/**` 的 deep-import / 交易写面禁列必须报 error」+「门自身零命中」，把本块挪到
  //      12b 之后三条同时红（SIGLA-685 实测）。
  //      ✅ 曾经压着它的那条存量红已清（SIGLA-687 把 `src/screens/chart` 的 23 个平铺文件
  //      按域分成 `funding/` `order-book/` `recent-trades/` 三面）⇒ `arch-dir-shape` 绿，
  //      CI 把整组当一个 step 跑（`.github/workflows/ci.yml` 的 `fixtures` job：`scripts/ci-fixtures.mjs`）也不再被别的红盖住，
  //      红/绿位现在真的量得到块序回归。
  //
  //      重列 axios：flat config 同 key 后者整体替换前者，否则 `__mocks__/` · `webview-src/` ·
  //      `index.js` 这些此前吃 block 4 的文件会**丢掉** axios 禁用（同 block 12 / 12a 的处理）。
  //      `app/**` 曾由 12c 单独罩着、而 12c 没重列 axios；SIGLA-685 删掉了 12c——它落地后的禁列
  //      是本块的**真子集**（只差 axios），留着就是一块把 axios 顶掉的死配置。删掉后 `app/**`
  //      直接落到本块，四道闸一条不少，axios 一并补齐。
  //
  //      no-restricted-syntax 同理整体替换 block 4 对 mobile 的 `["error", USE_REQUEST_SELECTOR]`，
  //      故重列 USE_REQUEST_SELECTOR。金融 / Hermes / CJK 那几组
  //      选择器从不挂 mobile（block 11 的 files 是 `contexts/*/src/**`），本块顶不掉它们。
  //
  //      空集探针：本 glob **不进** `scripts/arch-glob-coverage.mjs` 的 CRITICAL_GLOBS——那张表治的是
  //      「context 包物理落点漂移让 glob 静默失活」，而 `apps/mobile/**` 只要这个壳还在就恒非空，
  //      失活模式不适用。真正的新增违规门禁在 `lint:repo`：它扫的是
  //      `apps/**/*.{ts,tsx,js,jsx,mjs,cjs}`，与本块 files 同形，**整包罩面确实进 CI**。
  {
    files: ["apps/mobile/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
            BARE_RN_IMAGE_BAN,
            BARE_RN_LIST_BAN,
            FLASH_LIST_SINGLE_DOOR_BAN,
            HAPTICS_SINGLE_DOOR_BAN,
            GORHOM_RETIRED_BAN,
            TRUE_SHEET_SINGLE_DOOR_BAN,
            ...ICON_SINGLE_DOOR_BANS,
          ],
          patterns: [BOTTOM_TABS_BAN],
        },
      ],
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        ...ANIMATED_IMAGE_SELECTORS,
        ...CSS_INTEROP_ANIMATION_SELECTORS,
      ],
    },
  },

  // 12b) apps/mobile 跨 context 边界 + 交易写面禁列：与 12 同构，但 mobile 只需写面这一组
  //      （deep-import 由 `@sigla/*/src/*` 一并拦住，与 web 同口径）。
  //      ⚠️ 必须排在 12m **之后**：本块的禁列是 12m 的超集，后置才不被底座顶掉。
  {
    files: ["apps/mobile/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...MOBILE_PATHS_SHARED_WITH_LIST_DOOR, FLASH_LIST_SINGLE_DOOR_BAN],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-door) 虚拟化列表单门自身：`src/ui/infra/flash-list/FlashList.ts` 是唯一准 import `@shopify/flash-list` 的文件
  //           （remapProps 注册就挂在它的模块体上，见 FLASH_LIST_SINGLE_DOOR_BAN）。
  //           必须紧跟 12b 之后：flat config 同 rule key 后者整体替换前者，故这里把 12b 的
  //           paths / patterns 各自列全，只减掉单门那一条——**减的是门，不是白名单**。
  {
    files: ["apps/mobile/src/ui/infra/flash-list/FlashList.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: MOBILE_PATHS_SHARED_WITH_LIST_DOOR,
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-haptics-door) 触觉单一门面自身（SIGLA-680）：`src/platform/haptics/haptics.ts` 是唯一准
  //           import `expo-haptics` 的文件（四个语义 API 与分流见 HAPTICS_SINGLE_DOOR_BAN）。
  //           必须紧跟 12b / 12b-door 之后：flat config 同 rule key 后者整体替换前者，故这里把
  //           12b 的 paths / patterns 各自列全，只减掉触觉单门那一条——**减的是门，不是白名单**。
  //           （MOBILE_PATHS_SHARED_WITH_LIST_DOOR 已含 HAPTICS_SINGLE_DOOR_BAN，filter 减掉它。）
  {
    files: ["apps/mobile/src/platform/haptics/haptics.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...MOBILE_PATHS_SHARED_WITH_LIST_DOOR.filter((ban) => ban !== HAPTICS_SINGLE_DOOR_BAN),
            FLASH_LIST_SINGLE_DOOR_BAN,
          ],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-kv-store-door) 本地 KV 门自身（SIGLA-816）：只有 `src/platform/storage/kvStore.ts` 准 import
  //           `expo-sqlite` / `expo-sqlite/kv-store`（理由见 KV_STORE_SINGLE_DOOR_BANS）。与 12b-haptics-door
  //           同形：紧跟 12b 之后、把 12b 的 paths / patterns 各自列全，只减掉 KV 单门那两条。
  {
    files: ["apps/mobile/src/platform/storage/kvStore.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...MOBILE_PATHS_SHARED_WITH_LIST_DOOR.filter(
              (ban) => !KV_STORE_SINGLE_DOOR_BANS.includes(ban),
            ),
            FLASH_LIST_SINGLE_DOOR_BAN,
          ],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-true-sheet-door) 原生 sheet 门自身（ADR-0233）：只有 `Sheet.tsx` 准 import TrueSheet。同 12b-haptics-door 形：
  //           把 12b 的 paths / patterns 列全，只减掉 TrueSheet 单门那一条——**减的是门，不是白名单**。
  {
    files: ["apps/mobile/src/ui/infra/sheet/Sheet.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...MOBILE_PATHS_SHARED_WITH_LIST_DOOR.filter(
              (ban) => ban !== TRUE_SHEET_SINGLE_DOOR_BAN,
            ),
            FLASH_LIST_SINGLE_DOOR_BAN,
          ],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-icon-door) 图标单门自身（ADR-0203 决策 8，SIGLA-1692）：只有这三个文件准 import `@expo/vector-icons` /
  //           `expo-symbols`（各自理由见 ICON_SINGLE_DOOR_BANS）。与 12b-true-sheet-door 同形：紧跟 12b 之后、把 12b 的
  //           paths / patterns 各自列全，只减掉图标单门那两条——**减的是门，不是白名单**。
  {
    files: [
      "apps/mobile/src/ui/primitives/icon/Icon.tsx",
      "apps/mobile/src/ui/primitives/icon/Icon.ios.tsx",
      "apps/mobile/src/ui/foundation/iconName.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...MOBILE_PATHS_SHARED_WITH_LIST_DOOR.filter(
              (ban) => !ICON_SINGLE_DOOR_BANS.includes(ban),
            ),
            FLASH_LIST_SINGLE_DOOR_BAN,
          ],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12b-swift-ui-host-door) SwiftUI 宿主门自身（SIGLA-2153）：只有 `SwiftUIHost.tsx` 准 import `@expo/ui/swift-ui` 的 `Host`。
  //           同 12b-true-sheet-door 形：把 12b 的 paths / patterns 列全，只减掉这一条——**减的是门，不是白名单**。
  {
    files: ["apps/mobile/src/ui/infra/swift-ui-host/SwiftUIHost.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...MOBILE_PATHS_SHARED_WITH_LIST_DOOR.filter(
              (ban) => ban !== SWIFT_UI_HOST_SINGLE_DOOR_BAN,
            ),
            FLASH_LIST_SINGLE_DOOR_BAN,
          ],
          patterns: [MOBILE_DEEP_IMPORT_BAN, BOTTOM_TABS_BAN],
        },
      ],
    },
  },

  // 12a) 服务端运行时边界（ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）：Worker 只准吃 context 的
  //      `@sigla/*/server` 门，**禁吃 `.` 门**、禁 React。
  //      根因是实测的：`.` 门是 barrel，服务端只要 `fetchCryptoSurface`，但 barrel 会把 `headless/hooks/*`
  //      一起拖进来——zustand store 有模块级副作用 ⇒ esbuild 不敢剥，250.85 KiB 的 bundle 里混着 17KB
  //      `react.production.js` + 16KB `zustand/middleware`。人肉 review 看不见（import 那行完全正常），
  //      故上 lint：把「React 混进 Worker」从一次性清理变成结构上不可复发。
  //      与 `arch-headless-purity` 的分工：探针守「门后闭包干净」，本规则守「消费方走对门」。
  {
    // 不 ignore 测试：worker 测试用 `vi.mock("<门>")` 顶 ACL 出口，门写错了 mock 就静默不生效
    //（测试照跑、打的是真上游）。这类漂移正是本规则要抓的。
    files: SERVER_RUNTIME_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          // 重列 axios：flat config 同 key 后者整体替换前者，否则丢掉 block 4 的 axios 禁用（同 block 12）。
          paths: [
            {
              name: "axios",
              message:
                "禁直接 import axios。HL 链路走 Hyperliquid SDK（@nktkas/hyperliquid，封装在 @sigla/shared-kernel/hl-acl）；其他非 HL 的 HTTP 在 React Query 的 queryFn/mutationFn 里用 ky（ADR-0011）。",
            },
          ],
          patterns: [
            {
              group: ["@sigla/*/src/*"],
              message:
                "跨 context 只能 import 对方包的 published 门（ADR-0007），禁深入其 src 内部。",
            },
            {
              group: ["react", "react-dom", "react/*", "react-dom/*"],
              message:
                "服务端运行时必须 React-free（ADR-0083 D4）——Worker 里没有渲染器，React 进 bundle 纯属冷启动开销。",
            },
          ],
        },
      ],
      // 「只准 `.` 门之外的 `/server` 子路径」用选择器而非 no-restricted-imports 的 group：
      // group 走 gitignore 语义，`@sigla/*` 一旦匹配上就连同其下所有子路径一起排除，`!@sigla/*/server`
      // 这类负 pattern **无法**把被排除父目录下的东西再放回来（实测：`/server` 照样被判违规）。
      // 选择器直接对 source 串做正则，精确只咬「裸包名」这一形态，且不枚举 context 名（新增 context 自动生效）。
      // 重列 USE_REQUEST_SELECTOR：flat config 同 key 后者整体替换前者，否则丢掉 block 4 的既有断言
      //（在这里连带从 warn 升成 error——Worker 里根本不可能有 React hook，误伤面为零）。
      "no-restricted-syntax": [
        "error",
        USE_REQUEST_SELECTOR,
        {
          // `/` = `/`——写成字面斜杠会提前终结 esquery 的正则字面量。
          // 负前瞻放行**生来只服务 Worker、零 React 依赖**的横向包（不是 context barrel）：
          // `cors-policy`（ADR-0222）、`unified-search`（ADR-0251，纯意图 / 分组函数）、
          // `durable-work`（ADR-0330 §2，DO 事务 outbox / alarm 合成，只依赖 zod）、
          // `do-sqlite`（ADR-0327 §4，DO SQLite 端口与按命名空间迁移 runner，零依赖）、
          // `approval-protocol`（ADR-0321，通用审批状态机与线上投影，只依赖 zod）、
          // `agent-tooling`（ADR-0327 §3，tool 契约层，React-free）、
          // `agent-harness`（ADR-0327 §6，运行循环机制与端口，React-free）、
          // `observability`（ADR-0317，`.` 门纯 TS：脱敏 / 哈希 / 选项，SDK 只在 `/cloudflare` 门）、
          // `contract-kit`（ADR-0319 §2，`.` 门是描述符构造器与兼容检查，只依赖 zod；Hono 适配在 `/hono` 门）。
          selector:
            "ImportDeclaration[source.value=/^@sigla\\u002F(?!(?:cors-policy|unified-search|durable-work|do-sqlite|approval-protocol|agent-tooling|agent-harness|observability|contract-kit)$)[^\\u002F]+$/]",
          message:
            "服务端运行时禁 import context 的 `.` 门——它是 barrel，会把 headless/hooks + react + zustand 拖进 Worker bundle（ADR-0083 D4 实测 33KB）。改走 `@sigla/<ctx>/server`；该门缺符号就去 contexts/<ctx>/src/server.ts 补导出。",
        },
        {
          // `/shell` 门是两壳的非渲染代码（客户端卡片读模型、API 客户端），经 `@sigla/shared-kernel` 包根把 zustand 拖进 Worker
          //（SIG-51：bot 产物闸红过一次）。Worker 只吃 `/server`；缺符号去 contexts/<ctx>/src/server.ts 显式补导出。
          selector: "ImportDeclaration[source.value=/^@sigla\\u002F[^\\u002F]+\\u002Fshell$/]",
          message:
            "服务端运行时禁 import context 的 `/shell` 门（客户端代码会把 zustand / API 客户端拖进 Worker bundle，SIG-51）。改走 `@sigla/<ctx>/server`；缺符号就去 contexts/<ctx>/src/server.ts 显式补导出。",
        },
      ],
    },
  },

  // 12a') context 的 `/server` 门（Worker 与其它 context 的服务端代码）不得转出 / 引入客户端代码（SIG-51）：`./shell`、`headless/`、
  //       `application/client/`、`infrastructure/client/` 都会经 `@sigla/shared-kernel` 包根把 zustand 拖进 Worker bundle。
  //       Worker 要用的卡片 kind / wire 解码放到 domain / infrastructure 的非 client 目录，再在这里显式导出。
  {
    files: ["contexts/*/src/server.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(ExportAllDeclaration, ExportNamedDeclaration, ImportDeclaration)[source.value=/^\\.\\u002F(?:shell|headless|application\\u002Fclient|infrastructure\\u002Fclient)(?:$|\\u002F)/]",
          message:
            "`/server` 门不得转出或引入客户端代码（`./shell` / `headless/` / `*/client/`），会把 zustand 拖进 Worker（SIG-51）。把 Worker 要的模块挪到非 client 目录后显式导出。",
        },
      ],
    },
  },

  // 12b) horizontal product widgets boundary（ADR-0014）
  {
    files: ["packages/widgets/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/tests/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*"],
              message:
                "@sigla/widgets 是横向产品组件包，禁反向依赖 apps/web。theme/lang/assets 由 app 经 props 注入（ADR-0014）。",
            },
            {
              group: ["@sigla/*/src/*"],
              message:
                "@sigla/widgets 跨包只能走 published index/subpath，禁深入 src 内部（ADR-0014）。",
            },
            {
              group: ["@sigla/{account,perps,spot,vaults,staking,funds,portfolio}"],
              message:
                "@sigla/widgets 不能直接依赖业务 context hooks/mutations；由 feature composite 注入数据和 callbacks（ADR-0014）。",
            },
          ],
        },
      ],
    },
  },

  // 12c) 选择器语义包边界（ADR-0142 §2）：端口在包内、适配在壳内（依赖倒置）。
  //      开「packages → contexts」这条边会让横向包沦为全局 Market 聚合点（ADR-0024 / 0025 否决过），故 lint 钉死。
  {
    files: MARKET_SELECTOR_PACKAGE_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*"],
              message: "@sigla/market-selector 是横向包，禁反向依赖壳（ADR-0142 §1）。",
            },
            {
              group: ["@sigla/*", "!@sigla/shared-kernel"],
              message:
                "@sigla/market-selector 只准依赖 @sigla/shared-kernel（ADR-0142 §2）。context 读模型由壳适配成 Selector Facets 再传进来，本包不 import 任何 context。",
            },
            {
              group: ["react", "react-dom", "react/*", "react-dom/*"],
              message:
                "@sigla/market-selector 核心 React-free（ADR-0142）：store 经 zustand 暴露 hook，包内不直接 import React。",
            },
          ],
        },
      ],
    },
  },

  // 12d) 会话 store 横向包边界（ADR-0237 决策 1；待发送队列与分区字段见 ADR-0252 第 17 条）：协议与缓存，无领域不变量。开「packages → contexts」这条边会让它变成
  //      Bot 与 social 的聚合点（ADR-0237 否决项：`bot ⊥ social` 只经本包契约相遇），故 lint 钉死。
  {
    files: CONVERSATION_STORE_PACKAGE_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*"],
              message: "@sigla/conversation-store 是横向包，禁反向依赖壳（ADR-0237 决策 1）。",
            },
            {
              group: ["@sigla/*"],
              message:
                "@sigla/conversation-store 不 import 任何 context 或包（ADR-0237 决策 1 / 4）：连接器、副本端口、ConversationSummary 由 bot / social 实现后注入，两壳合并。",
            },
            {
              group: ["react", "react-dom", "react/*", "react-dom/*", "zustand/react"],
              message:
                "@sigla/conversation-store React-free（ADR-0237 决策 1）：store 用 zustand/vanilla，React 侧订阅住各 context 的 headless/。",
            },
          ],
        },
      ],
    },
  },

  // 12e) 统一消息视图横向包边界（ADR-0365 §1）：只有形状与纯函数，无领域不变量。依赖任何 context 会让它变成 bot 与 social 的聚合点；
  //      依赖 React 会让 mobile / Worker 侧无法复用，故 lint 钉死。
  {
    files: CHAT_KERNEL_PACKAGE_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*"],
              message: "@sigla/chat-kernel 是横向包，禁反向依赖壳（ADR-0365 §1）。",
            },
            {
              group: ["@sigla/*"],
              message:
                "@sigla/chat-kernel 不 import 任何 context 或包（ADR-0365 §1）：投影由 bot / social 在各自 headless 实现，两壳统一界面消费。",
            },
            {
              group: ["react", "react-dom", "react/*", "react-dom/*"],
              message:
                "@sigla/chat-kernel React-free（ADR-0365 §1）：渲染器住 @sigla/widgets/chat 与 mobile ui/patterns/chat。",
            },
          ],
        },
      ],
    },
  },

  // 13) 新架构 context 包边界（ADR-0007 / CONTEXT-MAP.md）
  //     铁律 1：三层 React-free —— context 包 domain/application/infrastructure（+ src 根）禁 import react，
  //     React 只准进 headless/（ADR-0049，ui/ 已退役）。同时禁跨 context 深 import（只走对方 published index）。
  //     注：react ban 与 deep-import ban 合并到同一 patterns 数组，避免 no-restricted-imports 后定义覆盖。
  //     glob 用「ui 的补集」通配（REACT_FREE_LAYER_FILES + NON_UI_IGNORES），随 context 物理落点自动跟随（ADR-0007 Addendum #2）。
  {
    files: REACT_FREE_LAYER_FILES,
    // headless/ 是平台中立 React 层（hook/store/provider），允许 react、禁 react-dom（ADR-0049 决策7）；
    // 故从 React-free ban 豁免 react——但仍受金融 BigNumber 规则约束（NON_UI_IGNORES 不含 headless）。
    ignores: [...NON_UI_IGNORES, "contexts/*/src/headless/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          // 折叠工厂只归 headless/actions/（ADR-0108 决策 3）——三层也不许自己折门。
          paths: [TRADING_WRITE_FACTORY_BAN],
          patterns: [...REACT_FREE_IMPORT_BANS, BETA_SDK_IMPORT_BAN],
        },
      ],
    },
  },

  // ADR-0115：订单运行时在 React-free 接收层编排确认与执行，仅放行纯工厂。
  {
    files: ["contexts/*/src/application/order/ticket/*Runtime.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ ...TRADING_WRITE_FACTORY_BAN, importNames: ["useTradingWriteAction"] }],
          patterns: [...REACT_FREE_IMPORT_BANS, BETA_SDK_IMPORT_BAN],
        },
      ],
    },
  },

  //     铁律 1b：beta SDK re-allow —— `infrastructure/secure-client/` 是 `@polymarket/client` 的唯一合法
  //     落脚点（ADR-0067 决策 3 / ADR-0068；目录名由 ADR-0082 **部分** supersede）。本块**在 block 13
  //     之后**重列 React-free 两条 ban（免覆盖丢规则），刻意**不含** BETA_SDK_IMPORT_BAN
  //     ⇒ 该目录保留 React-free + 深 import 约束，但放行 beta 包。
  {
    files: ["contexts/prediction/src/infrastructure/secure-client/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        // paths 同样要重列（ADR-0108 决策 7 的折叠工厂禁用），否则被本块整体覆盖丢掉。
        { paths: [TRADING_WRITE_FACTORY_BAN], patterns: REACT_FREE_IMPORT_BANS },
      ],
    },
  },

  //     铁律 1c：推送域是 Supplier（ADR-0330 §1，SIG-126）—— `contexts/notifications` 不 import 任何生产方
  //     （bot / strategy / social）：意图形状由它的 `/contract` 发布，文案要的会话数据经它定义的端口由壳适配。
  //     本块在 block 13 之后，重列 React-free 两条 ban + paths（同 key 后者整体替换前者）；测试文件同样罩住。
  {
    files: ["contexts/notifications/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [TRADING_WRITE_FACTORY_BAN],
          patterns: [
            ...REACT_FREE_IMPORT_BANS,
            BETA_SDK_IMPORT_BAN,
            {
              group: [
                "@sigla/bot",
                "@sigla/bot/*",
                "@sigla/strategy",
                "@sigla/strategy/*",
                "@sigla/social",
                "@sigla/social/*",
              ],
              message:
                "notifications 是推送域的 Supplier（ADR-0330 §1）：不 import 生产方。意图形状归本包 `/contract`，会话预览 / 群名之类经 application/ports 的端口、由 apps/server 壳用生产方的 `/server` 门适配。",
            },
          ],
        },
      ],
    },
  },

  //     铁律 2：跨 context 只走 index（覆盖 headless/ 层；其余非 headless 层已在上一块覆盖）
  //     + 补 react-dom ban：上一块把 headless/ 整体 ignore 出 React-free 检查（因为 headless 允许 react），
  //     连带把 react-dom 也豁免掉了；headless 是平台中立层（ADR-0049 决策7）不能落 react-dom，故在此单独补上。
  {
    files: ["contexts/*/src/headless/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          // 折叠工厂在 context 内部也只准 actions 桶用（ADR-0108 决策 3）：别的层想自己折门，
          // 说明那层不该做这件事。actions 桶的 re-allow 块紧随其后。
          paths: [TRADING_WRITE_FACTORY_BAN],
          patterns: HEADLESS_LAYER_IMPORT_BANS,
        },
      ],
    },
  },

  //     铁律 2 的 actions 桶 re-allow：`headless/actions/` 是 ADR-0108 决策 3 指定的折叠落点，
  //     唯独它可以 import 折叠工厂。本块**在上一块之后**原样重列 headless 的 patterns
  //     （flat config 同 key 后者整体替换前者，不重列就把跨 context / react-dom / beta SDK 三条一起丢了），
  //     只去掉 paths 里的折叠工厂禁用。
  {
    files: ["contexts/*/src/headless/actions/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: HEADLESS_LAYER_IMPORT_BANS }],
    },
  },

  //     headless 禁 render 期派生（ADR-0131 决策 2）：hook/组件函数体里禁
  //     `new <Entity>()` / 裸调 `decode*(...)` / `.map()|.filter()` 建实体投影直接进返回值。
  //     落点判据在规则内部（useMemo / useState 初值 / 嵌套回调 / 模块级单例 = 合法，直接挂
  //     use*/JSX 组件函数体 = 错），本块只负责把三把闸挂到 headless 罩面（非测试）。
  //     独立 ruleId 让捕获率红绿环（`pnpm arch:rule-fixtures` 的 headless 节）能精确断言是哪条咬的。
  //     ⚠️ 不用 no-restricted-syntax：判据带作用域语义（「不在嵌套函数里」），esquery 表达不了，
  //       且该 key 在本仓已被多处整体覆写。
  {
    files: ["contexts/*/src/headless/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { "headless-render-derivation": headlessRenderDerivation },
    rules: {
      "headless-render-derivation/no-render-new-entity": "error",
      "headless-render-derivation/no-render-decode-call": "error",
      "headless-render-derivation/no-render-map-projection": "error",
    },
  },

  // 拦硬编码 JSX 文案（ADR-0012）：context ui + app 壳的用户可见文案必须经 <Trans>/t，禁裸文本。
  // scope 含 apps/web/src：壳层（Header/路由/trade 装配等）同样有用户可见文案，早先只罩 contexts/*/src/ui
  // 留下缺口——壳里硬编码文案（如移动端交易页）从不被拦。两处 .tsx UI 层统一受管。
  // 仅 .tsx（JSX 字面量只可能在 tsx）。eslint-plugin-react 7.37 的 jsx-no-literals
  // + elementOverrides 曾在任意无 initializer 的变量声明（for...of/for...in/let x;）上
  // null-deref 崩溃（上游 #3919 / 修复 PR #4044，未发版），已用 pnpm patch 修复，见
  // patches/eslint-plugin-react@7.37.5.patch。
  {
    files: ["contexts/*/src/ui/**/*.tsx", "apps/web/src/**/*.tsx"],
    ignores: ["**/*.test.tsx", "**/*.stories.tsx"],
    rules: {
      "react/jsx-no-literals": [
        "error",
        {
          allowedStrings: ["—", "·", "/", ":", "•", "×", "%", "↑", "↓", "+", "-", "~", "≈"],
          ignoreProps: true,
          // 豁免 Lingui 宏组件内的源文案（<Trans>Perpetuals</Trans> 等）。
          elementOverrides: {
            Trans: { allowElement: true },
            Plural: { allowElement: true },
            Select: { allowElement: true },
            SelectOrdinal: { allowElement: true },
          },
        },
      ],
    },
  },

  // e2e specs：Playwright 专用护栏（机械化「AI 写 spec」最易踩的坑，ADR-0050/0054）。
  //   - missing-playwright-await / valid-expect：漏 await 的 expect → 静默假绿，头号 AI bug
  //   - no-conditional-in-test：测试里的 if 分支掩盖非确定性（确定性层不该有；@live 例外靠 disable 带理由）
  //   - no-wait-for-timeout / prefer-web-first-assertions：禁裸等待、强制 web-first 断言
  {
    files: ["**/e2e/**/*.spec.ts"],
    ...playwright.configs["flat/recommended"],
    rules: {
      ...playwright.configs["flat/recommended"].rules,
      "playwright/missing-playwright-await": "error",
      "playwright/no-conditional-in-test": "error",
      "playwright/no-conditional-expect": "error",
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-force-option": "error",
      "playwright/prefer-web-first-assertions": "error",
    },
  },

  // e2e 全体（含 fixtures/mocks/global-setup）：补 type-aware 的 no-floating-promises=error。
  // plugin 的 missing-playwright-await 只盖 expect；漏 await 的 page 动作（click 等）靠这条兜。
  // e2e 有独立 tsconfig（apps/web/e2e/tsconfig.json），projectService 自动发现之。
  // 只开这一条、不整套 recommendedTypeChecked，避免 unsafe-* 噪音 + baseline 震荡。
  {
    files: ["**/e2e/**/*.ts"],
    // e2e 下的低层单测（*.test.ts）同全仓其他测试：不入 type-aware（不在 projectService 视野内）
    ignores: ["**/e2e/**/*.test.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },

  // 文件夹命名铁律（ADR-0062）：全仓 src 目录树一律 kebab-case。
  // 动机 = ① 消除大小写 footgun（全小写文件夹在 macOS 不敏感 / Linux CI 敏感之间零踩坑）；
  //        ② 消灭「这文件夹算不算组件」的分类纠结（一条规则通吃 feature 组 / 组件目录 / 分类桶）。
  // 目标态本就是 packages/* 已在跑的那套；本闸把 apps/web 早先的 camelCase 漂移收编并锁死。
  // 只管「文件夹」——文件命名（组件 PascalCase / hook·util camelCase 跟导出符号走）不入此闸，留 review。
  // carve-out：$locale 等 TanStack 路由参数目录（带 $）、xx-XX locale 码目录（BCP-47，合法非 kebab）。
  {
    files: ["apps/**", "packages/**", "contexts/**"],
    ignores: [
      "**/locales/**", // en-US / zh-CN 等 locale 码目录
      "apps/web/src/routes/**", // 文件路由：$locale 等参数目录
      "**/__*__/**", // Jest/Vitest 双下划线约定目录（__tests__ / __mocks__ / __snapshots__）
    ],
    plugins: { "check-file": checkFile },
    rules: {
      "check-file/folder-naming-convention": [
        "error",
        {
          "apps/*/src/**/": "KEBAB_CASE",
          "packages/*/src/**/": "KEBAB_CASE",
          "contexts/*/src/**/": "KEBAB_CASE",
        },
      ],
    },
  },

  // 15) 装配层 package by feature 纪律（apps/*/src/pages · screens）。
  //     ADR-0053 早写了「按域分子目录」「区块之间禁互引」，但纯文档约定的实测合规率是 0/53
  //     （规则立于 2026-07-02，pages/prediction 的 53 个平铺文件全在 07-16~20 创建）。
  //     文件落点是「写文件那一刻」的决策，靠文档拦不住，故机器化。规则不枚举面名——
  //     编码的是原则（兄弟不得互引），新增面/区块/壳自动生效，无 zone 表可漂。
  {
    files: ASSEMBLY_LAYER_FILES,
    plugins: { "package-by-feature": packageByFeature },
    rules: {
      "package-by-feature/no-sibling-face-import": "error",
      "package-by-feature/no-type-bucket-dir": "error",
    },
  },

  // 16) 钱包托管判别式纪律（#108，定案 #86；值域见 ADR-0207 §1）。
  //     #107 把 15 处 `walletClientType === "privy"` 收敛成 `custody` 单枚举 + 一组具名谓词；
  //     收敛是一次性的，长回来是持续压力（手上有 SessionWallet 时，`w.custody === "local"`
  //     永远是最短路径）。本闸把「读法经谓词」变成结构上不可复发。
  //     （原 `no-privy-string-sniff` 随 Privy 整体退役删除，SIGLA-1706。）
  //     用本地插件而非 no-restricted-syntax：后者在本仓已被 block 11/11c/11d/12a 四处覆写，
  //     再塞一个带路径白名单的覆盖块必然打翻其中一份（详见 tooling/eslint-rules/wallet-custody.mjs 顶注）。
  //     白名单写在规则默认值里（判据与规则同住），此处不重复配置。
  //     ignores 测试：闸管的是「调用点用谓词读意图」，测试夹具造 label 不是能力判定
  //     ——与 block 11/12/12b/13 同口径。
  {
    files: WALLET_CUSTODY_FILES,
    ignores: [...NON_UI_IGNORES, "**/e2e/**"],
    plugins: { "wallet-custody": walletCustody },
    rules: {
      "wallet-custody/no-bare-custody-comparison": "error",
    },
  },
  // 16b) 退役托管词汇闸（SIGLA-1489 / SIGLA-1706）：`custody` 旧值 `embedded` / `social` / `external`
  //      与 Privy 专有 `walletIndex` 已删出发布语言。
  //      与 16) 不同，**不豁免测试**：夹具里的旧值正是「迁移没迁完」的残留，AC 要求仓内零命中。
  //      `walletIndex` 的白名单随 Privy 适配器删除而清空（规则默认值）。
  {
    files: WALLET_CUSTODY_FILES,
    plugins: { "wallet-custody": walletCustody },
    rules: { "wallet-custody/no-retired-custody-vocabulary": "error" },
  },

  // 17) 钱包错误闭合分类纪律（#117）：壳只消费 WalletErrorKind，不再嗅探 provider/SDK 原始形状。
  {
    files: WALLET_ERROR_SHAPE_FILES,
    ignores: [...NON_UI_IGNORES, "**/e2e/**"],
    plugins: { "wallet-error-shape": walletErrorShape },
    rules: { "wallet-error-shape/no-raw-wallet-error-shape": "error" },
  },

  // 18) 金额舍位手搓闸（SIGLA-735，裁定 ADR-0132 决策 5）：禁 `.toFixed(N)` / `.toFormat(N)` /
  //     裸 `BigNumber.ROUND_*`，舍位方向一律由 kernel 四门（按意图具名、零可选参数）表达。
  //     存量（52 处）由 **规则自带的 baseline** 冻结，迁移分在 SIGLA-736~740 摊。
  //     白名单（kernel money / context domain / e2e / 测试）写在规则默认值里，此处不重复配置。
  //     出口：无量纲值走 `formatPercent(value, decimals)`；实在不属两者走带理由的 disable
  //     （`require-description` 已全局 error，无理由的 disable 本身会红）。
  {
    files: QUOTE_FORMAT_GATE_FILES,
    ignores: NON_UI_IGNORES,
    plugins: { "quote-format-gate": quoteFormatGate },
    rules: {
      "quote-format-gate/no-manual-quote-rounding": "error",
      "quote-format-gate/no-bare-rounding-mode": "error",
      // SIGLA-1038 / ADR-0168：分隔符归 kernel 数字门面，门面外禁 `.toFormat` / `Intl.NumberFormat`。
      "quote-format-gate/no-raw-number-grouping": "error",
      // SIGLA-1279 / ADR-0168：展示文本里裸 `.toFixed(...)` 必须经 `withThousands` 包裹，
      // 否则切非默认 Number Formatting 档位后原样印出 `.` 小数点、无分组。无 baseline——落地即零存量。
      "quote-format-gate/no-bare-tofixed-display": "error",
    },
  },

  // SIGLA-1188：只把百分比展示闸扩到 widgets；既有金额/分隔符三闸的罩面不变。
  {
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/widgets/src/**/*.{ts,tsx}"],
    ignores: NON_UI_IGNORES,
    plugins: { "quote-format-gate": quoteFormatGate },
    rules: { "quote-format-gate/no-raw-percent-display": "error" },
  },

  // 19) screens 不得自判身份纪律（SIGLA-824，父票 SIGLA-820，落 ADR-0141）：`useReadIdentity` 直调
  //     与身份 `status`/`provenance` 裸比较只准活在渲染门 + auth platform 层（同住
  //     `apps/mobile/src/platform/auth/`），screens/** 一律经 `AuthGate.tsx` 的派生 hook 读。
  //     白名单写在规则默认值里（判据与规则同住），此处不重复配置。
  {
    files: SCREEN_IDENTITY_GATE_FILES,
    ignores: NON_UI_IGNORES,
    plugins: { "screen-identity-gate": screenIdentityGate },
    rules: {
      "screen-identity-gate/no-screen-identity-hook": "error",
      "screen-identity-gate/no-screen-identity-comparison": "error",
    },
  },

  // 20) apps/mobile 字号只准来自阶梯（SIGLA-1588，父票 SIGLA-1582，落 ADR-0186 决策 2）：禁任意值字号
  //     （`text-[13px]`）、rem 字号类（`text-xs` …）与 `fontSize` 数字字面量。**零白名单、不设基线**——
  //     罩面与 12m 同形（整包：src / app / 根配置 / 测试），不挂 ignores；存量已由 SIGLA-1584 ~ 1587 清零。
  //     独立插件 ruleId，不受 no-restricted-syntax 的块序覆写影响。捕获率红绿环在 `scripts/arch-rule-fixtures.mjs`。
  {
    files: ["apps/mobile/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { "mobile-type-ramp": mobileTypeRamp },
    rules: {
      "mobile-type-ramp/no-off-ramp-font-size-class": "error",
      "mobile-type-ramp/no-numeric-font-size": "error",
    },
  },

  // 20b) apps/mobile 页边距只准走 `gutter` token（SIGLA-1772，父票 SIGLA-1758）：禁 `mx-4` / `-mx-4` / `mx-[16px]`，
  //      以及 `contentContainerClassName` / `tabsClassName` 上的 `px-4` / `p-4`（inlineRem = 14 下渲染成 14pt，稿里 16pt）。
  //      零白名单、不设基线，罩面与 20 同形。
  {
    files: ["apps/mobile/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { "mobile-gutter": mobileGutter },
    rules: { "mobile-gutter/no-raw-page-margin": "error" },
  },

  // 21) apps/mobile 的 `src/ui` 只准从入口进（SIGLA-1590，父票 SIGLA-1582，落 ADR-0185 决策 2）：`src/ui` 之外
  //     禁深 import ui 内部文件，只准 `…/ui`（全部消费方）与 `…/ui/testing`（仅测试文件）两道门。**零白名单、
  //     不设基线**——存量 150 处深 import 已由 SIGLA-1590 一次 codemod 清零。罩面与 20 同形（整包），ui 内部互引
  //     由规则自身按文件路径放行。独立插件 ruleId，不进 no-restricted-imports（那个 key 在 12m / 12b / 门块间
  //     逐块整体覆写，塞进去就得跟每块重列）。捕获率红绿环在 `scripts/arch-rule-fixtures.mjs`。
  {
    files: ["apps/mobile/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { "mobile-ui-entry": mobileUiEntry },
    rules: {
      "mobile-ui-entry/no-deep-ui-import": "error",
      // ui 不依赖业务包（ADR-0331 §5，SIG-152）：只放行 design-tokens / shared-kernel，规则自身按文件路径只罩 src/ui/**
      "mobile-ui-entry/no-context-import-in-ui": "error",
    },
  },

  // 22) apps/mobile 禁 hex 颜色字面量（SIGLA-1606，父票 SIGLA-1582，落 ADR-0185 决策 6）：颜色只准来自主题 token
  //     （palette.generated.ts）与固定色常量（ui/foundation/fixedColors.ts）。罩面 = src / app 的运行时源码，测试文件
  //     与 scripts/ 出图工具不在罩面（理由见规则模块头注）。色源与具名豁免（二维码 / 主题加载前兜底面）的文件名单写死在
  //     规则模块里、不在这里挂 ignores——豁免面由 `scripts/arch-rule-fixtures.mjs` 逐条对账。
  {
    files: ["apps/mobile/{src,app}/**/*.{ts,tsx,js,jsx}"],
    ignores: [
      "apps/mobile/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "apps/mobile/**/__tests__/**",
      "apps/mobile/**/__mocks__/**",
    ],
    plugins: { "mobile-color": mobileColor },
    rules: { "mobile-color/no-hex-color-literal": "error" },
  },

  // 23) apps/mobile 屏根走 `Screen` 原语（ADR-0195 决策 3）：屏型（plain / grouped）是作用域，手写
  //     `flex-1 bg-background` 根等于没声明屏型，grouped 屏会静默退回 plain 配色。罩面 = 屏与路由的运行时源码；
  //     `src/ui/**`（`Screen` 自身所在）与测试文件不在罩面。捕获率红绿环在 `scripts/arch-rule-fixtures.mjs`。
  {
    files: ["apps/mobile/src/screens/**/*.tsx", "apps/mobile/app/**/*.tsx"],
    ignores: ["apps/mobile/**/*.{test,spec}.tsx"],
    plugins: { "mobile-screen": mobileScreen },
    rules: { "mobile-screen/no-hand-rolled-screen-root": "error" },
  },

  // 24) web 字号只准来自角色梯、圆角只准来自四档（SIGLA-1851，父票 SIGLA-1848，落 ADR-0223 决策 8）：禁任意值字号
  //     `text-[13px]`、默认字号类 `text-xs` … 与 `text-2xs`，禁任意值圆角 `rounded-[10px]` 与 `rounded-sm/md/lg/xl/2xl` 等派生档。
  //     三包全罩面 error、零白名单（迁移期的目录清单已随 SIGLA-1860 删除）。捕获率红绿环在 `scripts/arch-rule-fixtures.mjs`。
  {
    files: WEB_DESIGN_SCALE_FILES,
    ignores: WEB_DESIGN_SCALE_IGNORES,
    plugins: { "web-design-scale": webDesignScale },
    rules: {
      "web-design-scale/no-off-ramp-font-size-class": "error",
      "web-design-scale/no-off-scale-radius-class": "error",
    },
  },
  // 营销面（落地页流体标题、分享卡 artwork）不受字号梯约束（ADR-0223 决策 1），常设名单；圆角照常。
  {
    files: WEB_TYPE_RAMP_MARKETING_DIRS.map((dir) => `${dir}/**/*.{ts,tsx}`),
    rules: { "web-design-scale/no-off-ramp-font-size-class": "off" },
  },

  // apps/mobile 组件 Gallery 故事（ADR-0185 决策 7，SIGLA-1592）：`*.gallery.tsx` 按契约导出 `story` 对象，
  // 演示组件只在文件内用——Fast Refresh 对这类 dev-only 文件整页重载即可，不为它拆文件。
  {
    files: ["apps/mobile/src/ui/**/*.gallery.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },

  // 24) ID 生成库单门闸（SIGLA-1931，决策 SIGLA-1926 约定 4 / 9）：新业务 ID 一律 ULID，仓内唯一实现是
  //     `@sigla/shared-kernel` 的 `newUlid()`（Worker 走 `/server` 门）；幂等命令 `operationId` 经 `withOperationId`。
  //     禁直接 import `ulid` / `ulidx` / `uuid` / `nanoid`（静态 / 类型 / 动态 / require / export-from）。
  //     平台 `crypto.randomUUID()` 不咬（既有 UUID 列不迁，票面裁定）。**不豁免测试**（同 16b 口径）。
  //     用本地插件而非 `no-restricted-imports`：后者在本仓按路径多处覆写，罩全仓的新块必顶掉某份禁列
  //     （详见 tooling/eslint-rules/no-direct-id-lib.mjs 顶注）。shared-kernel 的豁免写在规则默认值里。
  {
    files: ID_LIB_GATE_FILES,
    plugins: { "no-direct-id-lib": noDirectIdLibPlugin },
    rules: { "no-direct-id-lib/no-direct-id-lib": "error" },
  },

  // 24b) Sentry SDK 接线闸（ADR-0317 §3，SIG-55）：`@sentry/*` 只准出现在 `packages/observability/**` 与各壳唯一的
  //      `src/platform/observability/sentry.ts`，脱敏白名单才绕不开。本地插件而非 `no-restricted-imports`，理由同 24。
  //      捕获率红绿环 `pnpm arch:sentry-import-fixtures`。
  {
    files: SENTRY_IMPORT_FENCE_FILES,
    plugins: { "sentry-import-fence": sentryImportFencePlugin },
    rules: { "sentry-import-fence/sentry-import-fence": "error" },
  },

  // 25) Lingui 具名占位一律 `${ph({ name })}`，不写裸对象 `${{ name }}`（两者编译产物逐字节相同）。
  //     ph() 返回 string，restrict-template-expressions / no-base-to-string 在类型层就不误报，
  //     不必从 linter 内部吞报告（那种钩子只有 ESLint 有）。纯语法规则，autofix。
  //     见 tooling/eslint-rules/lingui-ph-placeholder.mjs、docs/spikes/2026-11-17-oxlint-migration/FINDINGS.md。
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    plugins: { "lingui-ph-placeholder": linguiPhPlaceholder },
    rules: { "lingui-ph-placeholder/prefer-ph": "error" },
  },

  // 26) 壳测试禁 `vi.mock("@sigla/<ctx>")` 包根与 `@sigla/<ctx>/shell` 门（ADR-0323 §5，SIG-104 / SIG-114）：
  //     改经 `/testing` 门的 fake runtime 绑 registry，`/shell` 门后的纯函数用真实现。无 baseline；个案豁免写在
  //     规则的 SHELL_MOCK_EXEMPTIONS（逐条理由），过期由 `pnpm arch:root-gate` 对账。独立插件 ruleId，不受
  //     no-restricted-syntax 块序覆写影响。
  {
    files: SHELL_CONTEXT_ROOT_MOCK_FILES,
    plugins: { "shell-context-root-mock": shellContextRootMock },
    rules: { "shell-context-root-mock/no-context-root-mock": "error" },
  },

  // 26a) `vi.mock` / `vi.doMock` 的本地路径（相对 / `@/`）必须指向真实存在的模块（SIG-53 复盘）：指向已删 / 已搬走的
  //      文件时替身不挂、测试走真实现靠偶然通过，typecheck 看不见。全仓测试与测试 helper 都罩，无 baseline。
  {
    files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    plugins: { "vi-mock-path": viMockPath },
    rules: { "vi-mock-path/resolvable": "error" },
  },

  // 26b) web / mobile 壳生产代码不吃 `@sigla/<pkg>/server`（ADR-0323 §5 落地注，SIG-111）：渲染期派生走 `.` 门 hook，
  //      壳的非渲染代码（boot 装配 / 回调纯函数 / 错误类）走 `/shell` 门；`/server` 只给 Worker 与其它 context。
  //      测试 / fixture 放行；apps/desktop（Electron main / 执行器是 node 运行时）不罩。独立插件 ruleId。
  {
    files: SHELL_NO_SERVER_GATE_FILES,
    plugins: { "shell-no-server-gate": shellNoServerGate },
    rules: { "shell-no-server-gate/no-server-gate": "error" },
  },

  // 26c) 两壳收敛（ADR-0331 §2 §4，SIG-150）：
  //      · 壳里禁手写 `.times(100)` / `.div(100)` / `* 100` 百分比单位换算，出口 shared-kernel `formatRatioPercent`
  //        或 context `domain/calculators/`；存量由**规则自带 baseline** 冻结（双向棘轮），各域批次清零。
  //      · context 的 domain / application / infrastructure 与 `index.ts` / `server.ts` 禁 `@lingui/*`，
  //        两壳共用文案住 `headless/`。无 baseline。
  //      独立插件 ruleId，不受 no-restricted-syntax / no-restricted-imports 块序覆写影响。
  {
    files: SHELL_PERCENT_UNIT_FILES,
    plugins: { "shell-convergence": shellConvergence },
    rules: { "shell-convergence/no-percent-unit-math": "error" },
  },
  {
    files: LINGUI_BOUNDARY_FILES,
    plugins: { "shell-convergence": shellConvergence },
    rules: { "shell-convergence/no-lingui-outside-headless": "error" },
  },

  // 26d) 契约门依赖闸（ADR-0319 §1，SIG-73）：`contexts/*/src/contract/**` 只许 import zod、`@sigla/contract-kit` 的 `.` 门、
  //      其它 context 的 `/contract` 与本 contract 树内相对路径——线上形状不拖实现，兼容测试（SIG-79）才能单独取出这棵树。
  //      SIG-73 以 warn 落地，SIG-77 全部 context 迁完后转 error（存量零违规，不设 baseline）。独立插件 ruleId；红绿环在 `scripts/arch-rule-fixtures.mjs`。
  {
    files: ["contexts/*/src/contract/**/*.{ts,tsx,js,mjs}"],
    // 契约自己的单测要 import vitest / 别的门做断言，不是线上形状。
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { "contract-boundary": contractBoundaryPlugin },
    rules: { "contract-boundary/contract-boundary": "error" },
  },

  // 27) builder 字段单点（ADR-0323 §4，SIG-105）：下单 `builder: { b, f }` 只经 account `builderFeeField`
  //     （壳渲染走 `@sigla/account` 的 `useOrderBuilderFee`，壳非渲染代码走 `/shell` 门、Worker / 其它 context 走 `/server` 门的 `builderFeeField`）。
  //     NetworkConfig 的两个 builder getter 只准 account 自身与 shared-kernel network 调。
  //     独立 ruleId（全仓无他处配置 no-restricted-properties），不受 no-restricted-syntax 块序覆写影响。
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    ignores: ["contexts/account/**", "packages/shared-kernel/src/network/**"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...["getBuilderAddress", "getBuilderFeeTenthsOfBp"].map((property) => ({
          property,
          message:
            "builder 字段只经 account `builderFeeField`（ADR-0323 §4）：下单用 `builderFeeField(network, { venue, side })`，壳展示用 `useOrderBuilderFee()`。",
        })),
      ],
    },
  },

  // 28) 平台运行时收口三闸（ADR-0323 §3，SIG-108）。独立插件 ruleId，不受 no-restricted-* 块序覆写影响；
  //     捕获率红绿环在 `scripts/arch-rule-fixtures.mjs`，白名单逐条理由在规则模块里。
  //     ① `numberFormatConfig.set` 只准在 apps/*/src/boot/**（测试放行）；
  //     ② Worker 可达面（contexts/*/src/server.ts 与 shared-kernel/src/server.ts 相对 import 可达的文件，加载时现算）
  //        禁 import `@sigla/runtime-registry`；
  //     ③ shared-kernel 禁 `export const X = new …` / `create…()` 模块级实例导出。
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { "platform-runtime-gates": platformRuntimeGates },
    rules: { "platform-runtime-gates/number-format-set-in-boot": "error" },
  },
  {
    files: serverReachableFiles(),
    plugins: { "platform-runtime-gates": platformRuntimeGates },
    rules: { "platform-runtime-gates/no-registry-in-server": "error" },
  },
  {
    files: ["packages/shared-kernel/src/**/*.{ts,tsx}"],
    plugins: { "platform-runtime-gates": platformRuntimeGates },
    rules: { "platform-runtime-gates/no-module-instance-export": "error" },
  },

  // pre-commit 快档（ADR-0308 §2，提交 < 5s）：lint-staged.config.mjs 设 SIGLA_ESLINT_SKIP_TYPES=1。
  // 不建 TS 类型程序（单个 web 文件冷建 ~7s），type-aware 规则全关；完整 type-aware lint 在 CI lint job。
  // 类型规则关了，原本合法的 `eslint-disable … @typescript-eslint/no-unsafe-*` 会变「未使用」——
  // 两种未使用指令报告一起关，否则提交被误拦（--fix 还会把它们删掉）。
  ...(process.env.SIGLA_ESLINT_SKIP_TYPES === "1"
    ? [
        tseslint.configs.disableTypeChecked,
        {
          linterOptions: { reportUnusedDisableDirectives: "off" },
          rules: { "@eslint-community/eslint-comments/no-unused-disable": "off" },
        },
      ]
    : []),

  // Must be last to disable formatting-related rules from above
  prettier,
);
