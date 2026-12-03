// Vite 的 `?url` 导入（测试夹具取 ghostty-vt.wasm 的地址）。
declare module "*?url" {
  const url: string;
  export default url;
}
