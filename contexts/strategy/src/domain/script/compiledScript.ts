import type { CandleRead } from "../signal/candleObservation";
import { DSL_GLOBALS, type CompiledScript } from "../signal/dsl";
import type { SourceLocation } from "../signal/scriptError";

// 转译产物（策略版本里和源码一起存，ADR-0225 第 4 条）在运行时这一侧的约定。和 `compileScript.ts`（要拉 Babel）分开放：
// 沙箱里的引擎包只需要这里，不该把解析器带进去。
//
// 产物是一个函数表达式：`function (input, ta, …, state) {"use strict";` 独占第 1 行，源码从第 2 行原样（类型抹成空格）
// 开始，最后一行 `}`。所以产物第 L 行第 C 列 = 源码第 L − 1 行第 C 列；外壳把它包成模块时只能在第 1 行前面加东西。

/** 产物的第 1 行（函数头）。参数按 DSL_GLOBALS 的顺序。 */
export const COMPILED_HEADER = `function (${DSL_GLOBALS.join(", ")}) {"use strict";`;

/** 产物比源码多出来的行（函数头）。 */
const HEADER_LINES = 1;

const CANDLE_READS_PREFIX = "/* candle reads ";

export function wrapCompiled(erasedSource: string, candleReads: readonly CandleRead[]): string {
  // 元数据与函数头同一行，旧版本无需重存，也无需改变源码位置映射。
  const reads =
    candleReads.length === 0 ? "" : `${CANDLE_READS_PREFIX}${JSON.stringify(candleReads)} */ `;
  return `${reads}${COMPILED_HEADER}\n${erasedSource}\n}`;
}

/** 只读编译器写入的元数据，不在加载行情时重新解析脚本。 */
export function compiledCandleReads(compiled: string): readonly CandleRead[] {
  if (!compiled.startsWith(CANDLE_READS_PREFIX)) return [];
  return JSON.parse(
    compiled.slice(CANDLE_READS_PREFIX.length, compiled.indexOf(" */ ")),
  ) as readonly CandleRead[];
}

/** 产物求值得到的函数（按 DSL_GLOBALS 顺序收参）→ 引擎用的脚本。 */
export function bindCompiledScript(compiled: (...globals: unknown[]) => void): CompiledScript {
  return (dsl) => {
    compiled(...DSL_GLOBALS.map((name) => dsl[name]));
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 从异常的栈里找出脚本自己的那一帧，换回源码位置。`fileName` = 外壳加载产物时用的模块名 / 文件名（V8 栈帧格式
 * `… (versions/<id>.js:12:7)`）。拿不到栈（脚本 `throw` 的不是 Error）或栈里没有脚本的帧 → null。
 */
export function locateCompiledError(error: unknown, fileName: string): SourceLocation | null {
  // 不用 `instanceof Error`：别的 realm（vm 上下文）抛出的异常不是本 realm 的 Error。
  const stack: unknown =
    typeof error === "object" && error !== null ? (error as { stack?: unknown }).stack : undefined;
  if (typeof stack !== "string") return null;
  const frame = new RegExp(`${escapeRegExp(fileName)}:(\\d+):(\\d+)`).exec(stack);
  const [, lineText = "", columnText = ""] = frame ?? [];
  const compiledLine = Number.parseInt(lineText, 10);
  const column = Number.parseInt(columnText, 10);
  if (!Number.isInteger(compiledLine) || !Number.isInteger(column)) return null;
  const line = compiledLine - HEADER_LINES;
  return line >= 1 ? { line, column } : null;
}
