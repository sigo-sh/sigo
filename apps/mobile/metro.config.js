// Expo SDK 58 默认 Metro 已识别 pnpm monorepo（watchFolders / nodeModulesPaths / exports）。
// 这里加 NativeWind v4 的 Tailwind 编译入口，并把 Node 的 `crypto` 指到原生 quick-crypto：
// @hpke/core 的兜底分支有 `import("crypto")`（见 docs/research/rn-relay-crypto.md）。
const fs = require("node:fs");
const path = require("node:path");

const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
const resolveRequest = config.resolver.resolveRequest;

// 相对导入写真实后缀（`./GlassBackdrop.tsx`）时 Metro 命中精确文件，不再按平台挑 `.ios.tsx` / `.android.tsx`。
// 这里先看同名的平台文件在不在，在就解析它，不在才用原路径，让带后缀的导入和平台分派并存。
// 只按「文件是否存在」分流，不吞解析错误：平台文件存在但解析失败时照常抛出。
const RELATIVE_WITH_EXTENSION = /^(\.{1,2}\/.*)\.(tsx?|jsx?)$/;

function fileExists(context, filePath) {
  if (typeof context.fileSystemLookup === "function")
    return context.fileSystemLookup(filePath).exists;
  return fs.existsSync(filePath);
}

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = resolveRequest ?? context.resolveRequest;
  const name = moduleName === "crypto" ? "react-native-quick-crypto" : moduleName;
  const match = platform ? RELATIVE_WITH_EXTENSION.exec(name) : null;
  if (match) {
    const platformName = `${match[1]}.${platform}.${match[2]}`;
    const platformPath = path.resolve(path.dirname(context.originModulePath), platformName);
    if (fileExists(context, platformPath)) return resolve(context, platformName, platform);
  }
  return resolve(context, name, platform);
};

module.exports = withNativeWind(config, { input: "./global.css" });
