import { describe, expect, it } from "vitest";

import { bindWasmExports } from "./wasm-exports.ts";

interface Fake {
  readonly memory: WebAssembly.Memory;
  add(a: number, b: number): number;
}

describe("wasm 导出绑定", () => {
  const memory = new WebAssembly.Memory({ initial: 1 });

  it("memory 与列出的函数都在时原样返回导出对象", () => {
    const raw = { memory, add: (a: number, b: number) => a + b };
    const bound = bindWasmExports<Fake>(raw, ["add"]);
    expect(bound.add(2, 3)).toBe(5);
    expect(bound.memory).toBe(memory);
  });

  it("缺 memory 时报错", () => {
    expect(() => bindWasmExports<Fake>({ add: () => 0 }, ["add"])).toThrow("memory");
  });

  it("缺函数或导出不是函数时报出导出名", () => {
    expect(() => bindWasmExports<Fake>({ memory }, ["add"])).toThrow("add");
    expect(() => bindWasmExports<Fake>({ memory, add: memory }, ["add"])).toThrow("add");
  });
});
