import { runBacktest } from "../../domain/engine/backtest";
import { stepEngine, warmupEngine } from "../../domain/engine/session";
import { loadCompiledScript } from "../../domain/script/__fixtures__/loadCompiled";
import { locateCompiledError } from "../../domain/script/compiledScript";
import type { SandboxBundle, ScriptSandbox } from "../ports";

/**
 * 进程内的沙箱替身（只给 node 单测）：和 Dynamic Workers 外壳同一份契约——包里找版本、按 `versions/<id>.js` 加载产物、
 * 整段回测 / 预热一次跑完、推进一步一次调用；调用是异步的，所以用例里的并发问题照样会暴露。真沙箱（断网 / 屏蔽层 /
 * CPU 上限）在 apps/strategy 的 workerd 集成测里。
 */
export function createInProcessSandbox(): ScriptSandbox & { readonly calls: () => number } {
  let calls = 0;
  async function load(bundle: SandboxBundle, versionId: string) {
    calls += 1;
    await Promise.resolve();
    const version = bundle.loadCode().find((item) => item.id === versionId);
    if (version === undefined) throw new Error(`unknown version ${versionId}`);
    const fileName = `versions/${versionId}.js`;
    return {
      script: loadCompiledScript(version.compiled, fileName),
      locateError: (error: unknown) => locateCompiledError(error, fileName),
    };
  }
  return {
    calls: () => calls,
    async backtest({ bundle, versionId, input }) {
      return runBacktest({ ...input, ...(await load(bundle, versionId)) });
    },
    async warmup({ bundle, versionId, input }) {
      return warmupEngine({ ...input, ...(await load(bundle, versionId)) });
    },
    async step({ bundle, versionId, input }) {
      return { ok: true, outcome: stepEngine({ ...input, ...(await load(bundle, versionId)) }) };
    },
  };
}
