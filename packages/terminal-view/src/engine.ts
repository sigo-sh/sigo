import { Ghostty } from "ghostty-web";
// 引擎 wasm 走独立资源地址，由使用方的 Vite 构建产出：桌面 CSP 不放行 data: URL，不能用 ghostty-web 内嵌的那份。
import wasmUrl from "ghostty-web/ghostty-vt.wasm?url";

/**
 * 已加载的终端引擎（libghostty-vt wasm）。对外不透明：调用方只把它交给 `mountTerminalView`，
 * 不接触 ghostty-web 类型。同一个引擎可挂多个视图。
 */
export interface TerminalEngine {
  readonly kind: "terminal-engine";
}

const engines = new WeakMap<TerminalEngine, Ghostty>();
let loading: Promise<TerminalEngine> | undefined;

/** 加载并缓存引擎；全页只加载一次，失败时清掉缓存以便重试。 */
export function loadTerminalEngine(): Promise<TerminalEngine> {
  loading ??= Ghostty.load(wasmUrl).then(
    (ghostty) => {
      const engine: TerminalEngine = Object.freeze({ kind: "terminal-engine" });
      engines.set(engine, ghostty);
      return engine;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** 包内取回 ghostty-web 实例；传入伪造对象时直接失败。 */
export function ghosttyOf(engine: TerminalEngine): Ghostty {
  const ghostty = engines.get(engine);
  if (!ghostty) throw new TypeError("不是由 loadTerminalEngine 加载的终端引擎");
  return ghostty;
}
