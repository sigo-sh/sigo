import { MAX_STATE_BYTES, utf8ByteLength } from "../value-objects/scriptLimits";
import type { ScriptState } from "./dsl";
import { ScriptError } from "./scriptError";

// 脚本 `state` 的保管（DSL 2，SIGLA-1870）：每根求值前给一份反序列化的副本，求值后序列化存下并查 64 KB 上限。
// 回测也逐根走 JSON 往返，和模拟部署逐根落盘的语义逐字一致（一次性回测 = 逐根推进，SIGLA-1877）；同时脚本没法靠
// `state` 在同一个 isolate 里跨调用攒对象（SIGLA-1865 FINDINGS §4：跨调用累积超内存不会报错，只能结构上消掉）。

export class ScriptStateCarrier {
  private json: string;

  /** `json` = 上次落盘的 state（模拟部署从快照恢复）；缺省为空对象。 */
  constructor(json = "{}") {
    this.json = json;
  }

  /** 已存下的 state（JSON 文本），进引擎快照。 */
  get serialized(): string {
    return this.json;
  }

  /** 本根求值用的副本。 */
  checkout(): ScriptState {
    return JSON.parse(this.json) as ScriptState;
  }

  /** 求值后存下；不能序列化或超限 → ScriptError（这根求值作废）。 */
  commit(state: ScriptState): void {
    let json: string;
    try {
      json = JSON.stringify(state);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ScriptError("invalid_state", `state must be JSON-serializable: ${reason}`);
    }
    const bytes = utf8ByteLength(json);
    if (bytes > MAX_STATE_BYTES) {
      throw new ScriptError(
        "state_too_large",
        `state is ${bytes} bytes after this bar; the limit is ${MAX_STATE_BYTES} bytes`,
      );
    }
    this.json = json;
  }
}
