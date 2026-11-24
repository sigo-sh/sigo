/* eslint-disable @typescript-eslint/no-require-imports -- Metro 配置由 Node CommonJS 加载 */
// Expo SDK 58 默认 Metro 已识别 pnpm monorepo（watchFolders / nodeModulesPaths / exports）。
// 这里只加 NativeWind v4 的 Tailwind 编译入口。
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

module.exports = withNativeWind(config, { input: "./global.css" });
