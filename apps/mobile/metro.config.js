// Expo SDK 58 默认 Metro 已识别 pnpm monorepo（watchFolders / nodeModulesPaths / exports）。
// 这里加 NativeWind v4 的 Tailwind 编译入口，并把 Node 的 `crypto` 指到原生 quick-crypto：
// @hpke/core 的兜底分支有 `import("crypto")`（见 docs/research/rn-relay-crypto.md）。
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) =>
  (resolveRequest ?? context.resolveRequest)(
    context,
    moduleName === "crypto" ? "react-native-quick-crypto" : moduleName,
    platform,
  );

module.exports = withNativeWind(config, { input: "./global.css" });
