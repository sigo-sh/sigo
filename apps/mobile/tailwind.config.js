/* eslint-disable @typescript-eslint/no-require-imports -- Tailwind 配置由 Node CommonJS 加载（非 app bundle） */
// NativeWind v4 + Tailwind v3 配置（ADR-0037）。
//
// ⚠️ 这里**不再写任何色值**（SIGLA-520 / ADR-0109）：取值的唯一真相源是 `packages/design-tokens`
// （ADR-0184，经生成的 `src/platform/theme/palette.generated.ts` 进 palette），color key 即 token 名
// （shadcn 语义名，两壳同名），本文件只把每个 className token 指到对应 CSS 变量，
// 变量值由 `src/platform/theme/themeVarStyles.ts` 用 NativeWind `vars()` 打在根 View 上、
// 随主题切换。imperative 侧（RN style / icon color）走 `useThemeColors()` 读同一份 palette。
// token 名单与本文件的逐字对齐由 `src/platform/theme/palette.test.ts` 钉死——
// **谁把 hex 抄回这里，那条测试立刻红**。
//
// 实心色用 `rgb(var(--x) / <alpha-value>)`（吃得下 `bg-primary/15` 这类 alpha 修饰符，变量存
// "R G B" 通道串）；半透明 token 用裸 `var(--x)`（值本身自带 alpha，拆不出通道）。
const plugin = require("tailwindcss/plugin");

// 字重工具类 → 具体 face（设计稿字体，见 `src/platform/theme/fonts.ts`）。
// RN 的 `fontWeight` 只对系统字体做合成，自定义字体必须逐字重当独立 family 点名；把映射放在
// 工具类这一层，**444 处调用点一个字都不用改**，`font-semibold` 自动就是 Hanken SemiBold。
// mono 另开一套显式类（`font-mono` / `font-mono-semibold` / `font-mono-bold`）：若让 `font-mono`
// 与 `font-bold` 叠加，family 由谁赢取决于 CSS 顺序，是不该赌的行为。
const SANS = "HankenGrotesk";
const MONO = "JetBrainsMono";
const siglaTypography = plugin(({ addUtilities }) => {
  addUtilities({
    ".font-normal": { fontFamily: `${SANS}_400Regular`, fontWeight: "400" },
    ".font-medium": { fontFamily: `${SANS}_500Medium`, fontWeight: "500" },
    ".font-semibold": { fontFamily: `${SANS}_600SemiBold`, fontWeight: "600" },
    ".font-bold": { fontFamily: `${SANS}_700Bold`, fontWeight: "700" },
    ".font-extrabold": { fontFamily: `${SANS}_800ExtraBold`, fontWeight: "800" },
    ".font-mono": { fontFamily: `${MONO}_400Regular`, fontWeight: "400" },
    ".font-mono-medium": { fontFamily: `${MONO}_500Medium`, fontWeight: "500" },
    ".font-mono-semibold": { fontFamily: `${MONO}_600SemiBold`, fontWeight: "600" },
    ".font-mono-bold": { fontFamily: `${MONO}_700Bold`, fontWeight: "700" },
  });
});

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  plugins: [siglaTypography],
  // 🔒 NativeWind 的动画 / 过渡类在 mobile 不存在（SIGLA-892，ADR-0122）：它们由
  // `react-native-css-interop` 在 JS 侧用 `makeMutable` + `withRepeat` / `withTiming` 驱动，
  // 卸载时不 `cancelAnimation` ⇒ `animate-*` 在 UI runtime 上泄漏永不结束的每帧回调。
  // 动画一律写 Reanimated 4 原生 CSS animation / transition（`style.animationName` /
  // `style.transitionProperty`）。关掉 corePlugins ⇒ 这些类根本不编译；ESLint 另有一道报错提示。
  corePlugins: {
    animation: false,
    transitionProperty: false,
    transitionDuration: false,
    transitionTimingFunction: false,
    transitionDelay: false,
  },
  theme: {
    // 圆角 fixed 档 = `packages/design-tokens` 的 RADIUS 生成产物（ADR-0203 决策 5），**这里不写数**；**整体覆写，不走
    // extend**——NativeWind 默认档（2xl / 3xl、裸 `rounded`）就此不存在。capsule / concentric 是算式，走
    // `src/ui/foundation/radius.ts`。与产物的同一性及源码结构闸见 `src/ui/foundation/radius.test.ts`。
    borderRadius: require("./src/platform/theme/borderRadius.generated.js"),
    // 字号阶梯 = `packages/design-tokens` 的 MOBILE_TYPE_RAMP 生成产物（ADR-0186），**这里不写数**：
    // 类名 `text-caption` … `text-display-lg`（px 字号 + 行高）。**整体覆写，不走 extend**（同上面圆角档）：
    // rem 字号类（`text-xs` …）存量已清零（SIGLA-1584 ~ 1587），默认档就此不存在——写了也不编译；
    // 写的当下由 ESLint `mobile-type-ramp/*` 报错并给修法（SIGLA-1588）。任意值 `text-[Npx]` 不受
    // theme 约束，只能靠那道 lint 闸。与产物的同一性由 `src/platform/theme/fontSize.test.ts` 钉死。
    fontSize: require("./src/platform/theme/fontSize.generated.js"),
    extend: {
      // 页边距 token（SIGLA-1772）：稿里页边距恒 16pt，`px-4` 在 inlineRem=14 下是 14pt（ADR-0121 不改 rem），
      // 页边距写 `px-gutter` / `mx-gutter` / `p-gutter`；由 `mobile-gutter/no-raw-page-margin` 守。
      spacing: { gutter: "16px" },
      fontFamily: {
        sans: [`${SANS}_400Regular`],
        mono: [`${MONO}_400Regular`],
      },
      colors: {
        background: "rgb(var(--color-background) / <alpha-value>)",
        card: "rgb(var(--color-card) / <alpha-value>)",
        // 控件填充半透明（ADR-0195 决策 2）：值自带 alpha，不吃 `/<alpha>` 修饰符
        fill: "var(--color-fill)",
        "fill-2": "var(--color-fill-2)",
        "fill-3": "var(--color-fill-3)",
        chip: "rgb(var(--color-chip) / <alpha-value>)",
        // 浮起控件面（ADR-0195 Addendum）：配 `useThemeElevation().overlay` 阴影
        float: "rgb(var(--color-float) / <alpha-value>)",
        border: "rgb(var(--color-border) / <alpha-value>)",
        hair: "var(--color-hair)",
        foreground: "rgb(var(--color-foreground) / <alpha-value>)",
        "muted-foreground": "rgb(var(--color-muted-foreground) / <alpha-value>)",
        "text-3": "rgb(var(--color-text-3) / <alpha-value>)",
        long: "rgb(var(--color-long) / <alpha-value>)",
        short: "rgb(var(--color-short) / <alpha-value>)",
        "long-fill": "rgb(var(--color-long-fill) / <alpha-value>)",
        "short-fill": "rgb(var(--color-short-fill) / <alpha-value>)",
        warning: "rgb(var(--color-warning) / <alpha-value>)",
        "long-wash": "var(--color-long-wash)",
        "short-wash": "var(--color-short-wash)",
        primary: "rgb(var(--color-primary) / <alpha-value>)",
        "primary-dim": "var(--color-primary-dim)",
        "primary-foreground": "rgb(var(--color-primary-foreground) / <alpha-value>)",
        info: "rgb(var(--color-info) / <alpha-value>)",
        "on-fill": "rgb(var(--color-on-fill) / <alpha-value>)",
        "disabled-text": "rgb(var(--color-disabled-text) / <alpha-value>)",
        "outcome-yes": "rgb(var(--color-outcome-yes) / <alpha-value>)",
        "outcome-no": "rgb(var(--color-outcome-no) / <alpha-value>)",
        "outcome-yes-fill": "rgb(var(--color-outcome-yes-fill) / <alpha-value>)",
        "outcome-no-fill": "rgb(var(--color-outcome-no-fill) / <alpha-value>)",
      },
    },
  },
};
/* eslint-enable @typescript-eslint/no-require-imports -- 配对文件级 disable（disable-enable-pair） */
