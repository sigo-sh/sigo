import { runInThisContext } from "node:vm";

import type { CompiledScript } from "../../signal/dsl";
import { bindCompiledScript, locateCompiledError } from "../compiledScript";
import { compileScript } from "../compileScript";

/**
 * 在 node 里加载转译产物（只给测试用：Worker 禁止运行时求值，生产只在 Dynamic Workers 沙箱里加载）。带文件名加载，栈帧和
 * 沙箱里一样是 `<文件名>:行:列`，出错位置的换算走同一套代码。
 */
export function loadCompiledScript(compiled: string, fileName: string): CompiledScript {
  const fn = runInThisContext(`(${compiled})`, { filename: fileName }) as (
    ...globals: unknown[]
  ) => void;
  return bindCompiledScript(fn);
}

/** 源码 → 引擎输入里的 `script` + `locateError`（校验不过直接抛：测试里的源码应当合法）。 */
export function compileForTest(source: string, fileName = "versions/test.js") {
  const result = compileScript(source);
  if (!result.ok) throw new Error(`script rejected: ${JSON.stringify(result.issues)}`);
  return {
    script: loadCompiledScript(result.compiled, fileName),
    locateError: (error: unknown) => locateCompiledError(error, fileName),
  };
}
