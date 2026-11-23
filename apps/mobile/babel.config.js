// babel-preset-expo 负责 RN/Hermes 转译（含 TS）。
// NativeWind v4（ADR-0037）：`jsxImportSource: nativewind` + `nativewind/babel` preset 做 className 转换。
// v4 提供 `nativewind/jsx-runtime` 出口（与已废弃的 v5-preview 相反），故此处显式开 jsxImportSource——
// 全量 JSX emit `import { jsx } from "nativewind/jsx-runtime"`，v4 据此把 className 解析为 RN style。
// React Compiler 由 Expo SDK 54 的 app.json experiments.reactCompiler 打开；babel-preset-expo 根据
// Metro caller 挂载已安装的 compiler，不在这里重复注册 plugin。
// Lingui（ADR-0012）：macro 插件把 `@lingui/react/macro` 的 <Trans>/t 在编译期展开成 @lingui/react
// 运行时调用——对称 apps/web vite 里的同一插件。.po catalog 的编译另走 metro（@lingui/metro-transformer，
// 见 metro.config.js），与本插件分工不重叠。plugins 先于 presets 跑，故 macro 在 expo/nativewind 转译前展开。
module.exports = function (api) {
  api.cache(true);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "nativewind" }], "nativewind/babel"],
    // 注：曾显式补 `@babel/plugin-transform-class-static-block`（@formatjs/intl-pluralrules polyfill
    // 用了 static class block，SDK 54 的 babel-preset-expo 不转译 → metro 打包 SyntaxError）。
    // SDK 57 的 babel-preset-expo 已自带该转译（实测 `class A { static { … } }` 出 _createClass），
    // 插件成孤儿故删除。
    plugins: ["@lingui/babel-plugin-lingui-macro"],
  };
};
