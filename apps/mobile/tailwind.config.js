// NativeWind v4 + Tailwind v3。色值 / 圆角 / 字号档 / 布局间距全部来自 packages/design-tokens 的生成产物：
// 这里只把 className token 指向 CSS 变量，变量值由 ThemeProvider 的 vars() 打在根 View 上。
const plugin = require("tailwindcss/plugin");

const SANS = "HankenGrotesk";
const MONO = "JetBrainsMono";

// RN 的自定义字体必须把每个字重当独立 family 点名；工具类这一层替掉调用点的手写 fontFamily。
// oxlint-disable-next-line typescript/unbound-method -- addUtilities 是 Tailwind 插件 API 传入的已绑定回调。
const sigoTypography = plugin(({ addUtilities }) => {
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
  content: ["./index.js", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  plugins: [sigoTypography],
  // NativeWind 的 animate-* / transition-* 在 mobile 由 JS 驱动且卸载不取消；本仓动画走
  // Reanimated 4 原生 CSS animation（见 ui/primitives/skeleton），故关闭这些 core plugin。
  corePlugins: {
    animation: false,
    transitionProperty: false,
    transitionDuration: false,
    transitionTimingFunction: false,
    transitionDelay: false,
  },
  theme: {
    borderRadius: require("./src/platform/theme/borderRadius.generated.js"),
    fontSize: require("./src/platform/theme/fontSize.generated.js"),
    extend: {
      fontFamily: {
        sans: [`${SANS}_400Regular`],
        mono: [`${MONO}_400Regular`],
      },
      colors: require("./src/platform/theme/colors.generated.js"),
      spacing: require("./src/platform/theme/spacing.generated.js"),
    },
  },
};
