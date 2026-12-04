// wasm 导出绑定：核对 memory 与约定的函数导出都在，再按调用方声明的形状使用。解析 worker 与主线程编码器共用。

/** 核对 `raw` 带 memory 和 `functions` 里的每个函数导出，返回同一个对象（按 `T` 使用）。 */
export function bindWasmExports<T extends { readonly memory: WebAssembly.Memory }>(
  raw: WebAssembly.Exports,
  functions: readonly (keyof T & string)[],
): T {
  if (!(raw["memory"] instanceof WebAssembly.Memory))
    throw new Error("wasm module is missing the memory export.");
  for (const name of functions)
    if (typeof raw[name] !== "function")
      throw new Error(
        `wasm module is missing export ${name} (is this a Sigo build of libghostty-vt?).`,
      );
  // 上面已逐个核对导出存在且为函数；wasm 导出没有运行时签名，只能在此处约定。
  return raw as unknown as T;
}
