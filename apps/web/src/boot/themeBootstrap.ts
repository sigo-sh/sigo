/**
 * 首屏防闪（FOUC）内联脚本——在 hydration 前把 dark/light 主题与涨跌色 CSS 自定义属性
 * 提前打到 `documentElement` 上。`RootDocument.tsx` 把 `THEME_BOOTSTRAP` 塞进 `<script>`。
 */

/**
 * 涨跌色的三张手抄镜像表——**抄自 `@sigla/trade-settings`**（`TRADE_PALETTES` /
 * `tradeTextTonesTable()` / `LEGACY_COLOR_PREFERENCE_MIGRATION`），非独立孪生：唯一权威出处仍在那边，
 * 改配色档必须先改那边，这里同步跟改——`themeBootstrap.test.ts` 逐表断言 deep-equal，
 * 改漏了红绿灯变红，不会静默跑偏。
 * 不能直接 `import`：本文件的产出是 SSR + 首屏防闪同步内联脚本，`AppRoot`（连带
 * `@sigla/trade-settings` 的 zustand store 运行时）刻意 `lazy()` 以保 landing 路径零依赖
 * （见 `AppRoot.tsx` 顶部注释），静态 import 会把整个 store 运行时提前塞进这条关键路径。
 * 与 `platform/theme/theme.ts` 的 `DEFAULT_THEME`「运行时与内联脚本无法共享」是同一约束。
 */
export const TRADE_PALETTES_MIRROR = {
  classic: { cool: "#2ebd85", warm: "#f6465d" },
  brand: { cool: "#32D3D6", warm: "#F75B6D" },
  colorblind: { cool: "#3B9EFF", warm: "#FFA53B" },
};

/**
 * 文字口径（两档都取配色档原值；ADR-0366 取消了 light 的 AA 派生；与 `tradeTextTonesTable()` 对账）。
 */
export const TRADE_TEXT_TONES_MIRROR = {
  classic: {
    cool: {
      dark: {
        long: "#2ebd85",
        short: "#f6465d",
      },
      light: {
        long: "#2ebd85",
        short: "#f6465d",
      },
    },
    warm: {
      dark: {
        long: "#f6465d",
        short: "#2ebd85",
      },
      light: {
        long: "#f6465d",
        short: "#2ebd85",
      },
    },
  },
  brand: {
    cool: {
      dark: {
        long: "#32D3D6",
        short: "#F75B6D",
      },
      light: {
        long: "#32D3D6",
        short: "#F75B6D",
      },
    },
    warm: {
      dark: {
        long: "#F75B6D",
        short: "#32D3D6",
      },
      light: {
        long: "#F75B6D",
        short: "#32D3D6",
      },
    },
  },
  colorblind: {
    cool: {
      dark: {
        long: "#3B9EFF",
        short: "#FFA53B",
      },
      light: {
        long: "#3B9EFF",
        short: "#FFA53B",
      },
    },
    warm: {
      dark: {
        long: "#FFA53B",
        short: "#3B9EFF",
      },
      light: {
        long: "#FFA53B",
        short: "#3B9EFF",
      },
    },
  },
};

/** 存量四档代号 → 三档（ADR-0139 决策⑤）；未列出的旧值落默认档。 */
export const LEGACY_COLOR_PREFERENCE_MIGRATION_MIRROR = {
  popularity: "classic",
  "high-contrast": "classic",
  classic: "classic",
  "caring-model": "colorblind",
};

/* eslint-disable no-restricted-syntax -- 内嵌 JS 引导脚本源码里的实现注释，非用户可见文案，不走 Lingui */
export const THEME_BOOTSTRAP = `(function () {
  try {
    var stored = JSON.parse(localStorage.getItem("sigla-theme") || "{}");
    var theme = (stored.state && stored.state.theme) || "dark";
    if (stored.state && stored.state.preference === "system") {
      theme = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
  } catch (e) { var theme = "dark"; }
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme === "dark");
  var PALETTES = ${JSON.stringify(TRADE_PALETTES_MIRROR)};
  var TEXT_TONES = ${JSON.stringify(TRADE_TEXT_TONES_MIRROR)};
  var LEGACY_PREFERENCES = ${JSON.stringify(LEGACY_COLOR_PREFERENCE_MIGRATION_MIRROR)};
  // 查表一律走 hasOwnProperty：localStorage 是用户可写面，"constructor" 这类原型键
  // 在裸 obj[key] 下会返回函数而非 undefined，把兜底判断骗过去、后面整段脚本抛错。
  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
  try {
    var ts = JSON.parse(localStorage.getItem("sigla-trade-settings") || "{}").state || {};
    var pref = has(LEGACY_PREFERENCES, ts.colorPreference)
      ? LEGACY_PREFERENCES[ts.colorPreference]
      : ts.colorPreference;
    var upTone = ts.upTone || (ts.redGreenReverse === true ? "warm" : "cool");
  } catch (e) { var pref = "classic"; var upTone = "cool"; }
  if (!has(PALETTES, pref)) pref = "classic";
  if (upTone !== "warm") upTone = "cool";
  var palette = PALETTES[pref];
  var text = TEXT_TONES[pref][upTone][theme === "light" ? "light" : "dark"];
  var longFill = upTone === "cool" ? palette.cool : palette.warm;
  var shortFill = upTone === "cool" ? palette.warm : palette.cool;
  function toRgbTriplet(hex) {
    var value = parseInt(hex.slice(1), 16);
    return ((value >> 16) & 255) + ", " + ((value >> 8) & 255) + ", " + (value & 255);
  }
  var longRgb = toRgbTriplet(longFill);
  var shortRgb = toRgbTriplet(shortFill);
  var root = document.documentElement.style;
  root.setProperty("--long", text.long);
  root.setProperty("--long-rgb", longRgb);
  root.setProperty("--long-wash", "rgba(" + longRgb + ", 0.2)");
  root.setProperty("--short", text.short);
  root.setProperty("--short-rgb", shortRgb);
  root.setProperty("--short-wash", "rgba(" + shortRgb + ", 0.2)");
})();`;
/* eslint-enable no-restricted-syntax -- 引导脚本源码结束，恢复外部作用域的 i18n 规则检查 */
