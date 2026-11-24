// babel-preset-expo 负责 RN/Hermes 转译（含 TS）。
// NativeWind v4：`jsxImportSource: "nativewind"` + `nativewind/babel` 把 className 转成 RN style。
// React Compiler 由 app.json experiments.reactCompiler 打开，babel-preset-expo 按 Expo 约定挂载。
module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      ["babel-preset-expo", { jsxImportSource: "nativewind" }],
      "nativewind/babel",
    ],
  };
};
