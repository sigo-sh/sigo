// Metro dev 给每个模块注入 `module.hot`（metro-runtime/src/polyfills/require.js 的
// createHotReloadingObject）；生产 bundle 不注入，故为可选。只声明壳里用到的 dispose。
// `dispose` 每模块只存一个回调，后注册的覆盖先注册的。
declare namespace NodeJS {
  interface Module {
    readonly hot?: {
      dispose(callback: () => void): void;
    };
  }
}
