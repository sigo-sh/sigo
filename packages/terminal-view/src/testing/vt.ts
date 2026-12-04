// 浏览器测试里的 wasm libghostty-vt（@sigo/terminal-vt）：编译一次，测试文件内共用一个运行时与输入编码器。
import wasmUrl from "@sigo/terminal-vt/ghostty-vt.wasm?url";
import { createInputEncoders, type InputEncoders } from "@sigo/terminal-vt/input";
import { createVtRuntime, type VtRuntime } from "@sigo/terminal-vt/vt";

interface Vt {
  readonly runtime: VtRuntime;
  readonly encoders: InputEncoders;
}

let loaded: Promise<Vt> | undefined;

/** 编译包内的 wasm，建一个运行时（挂测试终端）与一套主线程输入编码器。 */
export function loadVt(): Promise<Vt> {
  loaded ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`Failed to fetch ghostty-vt.wasm: ${response.status}`);
    const module = await WebAssembly.compile(await response.arrayBuffer());
    return { runtime: await createVtRuntime(module), encoders: await createInputEncoders(module) };
  })();
  return loaded;
}
