import { Ghostty } from "ghostty-web";

/**
 * 已加载的终端引擎（libghostty-vt wasm）。对外不透明：调用方只把它交给 `mountTerminalView`，
 * 不接触 ghostty-web 类型。同一个引擎可挂多个视图。
 */
export interface TerminalEngine {
  readonly kind: "terminal-engine";
}

export interface LoadTerminalEngineOptions {
  /** wasm 文件地址（如 Vite 的 `ghostty-web/ghostty-vt.wasm?url`）；省略时用 ghostty-web 内嵌的 data URL。 */
  wasmUrl?: string;
}

const engines = new WeakMap<TerminalEngine, Ghostty>();
const loading = new Map<string, Promise<TerminalEngine>>();

/** 加载并缓存引擎；同一地址只加载一次，失败时清掉缓存以便重试。 */
export function loadTerminalEngine(
  options: LoadTerminalEngineOptions = {},
): Promise<TerminalEngine> {
  const key = options.wasmUrl ?? "";
  const cached = loading.get(key);
  if (cached) return cached;
  const pending = (options.wasmUrl ? Ghostty.load(options.wasmUrl) : Ghostty.load()).then(
    (ghostty) => {
      const engine: TerminalEngine = Object.freeze({ kind: "terminal-engine" });
      engines.set(engine, ghostty);
      return engine;
    },
  );
  pending.catch(() => loading.delete(key));
  loading.set(key, pending);
  return pending;
}

/** 包内取回 ghostty-web 实例；传入伪造对象时直接失败。 */
export function ghosttyOf(engine: TerminalEngine): Ghostty {
  const ghostty = engines.get(engine);
  if (!ghostty) throw new TypeError("不是由 loadTerminalEngine 加载的终端引擎");
  return ghostty;
}
