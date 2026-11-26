// Expo SDK 58 默认 Metro 已识别 pnpm monorepo（watchFolders / nodeModulesPaths / exports）。
// 这里加 NativeWind v4 的 Tailwind 编译入口，并把 Node 的 `crypto` 指到原生 quick-crypto：
// @hpke/core 的兜底分支有 `import("crypto")`（见 docs/research/rn-relay-crypto.md）。
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
const resolveRequest = config.resolver.resolveRequest;

// 相对导入写真实后缀（`./GlassBackdrop.tsx`）时 Metro 命中精确文件，不再按平台挑 `.ios.tsx` / `.android.tsx`。
// 这里先试同名的平台文件，没有再回落到原路径，让带后缀的导入和平台分派并存。
const RELATIVE_WITH_EXTENSION = /^(\.{1,2}\/.*)\.(tsx?|jsx?)$/;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = resolveRequest ?? context.resolveRequest;
  const name = moduleName === "crypto" ? "react-native-quick-crypto" : moduleName;
  const match = platform ? RELATIVE_WITH_EXTENSION.exec(name) : null;
  if (match) {
    try {
      return resolve(context, `${match[1]}.${platform}.${match[2]}`, platform);
    } catch {
      // 没有平台文件：用原路径。
    }
  }
  return resolve(context, name, platform);
};

module.exports = withNativeWind(config, { input: "./global.css" });
