import { parse, type ParserOptions } from "@babel/parser";

import type { ParamDeclaration } from "../signal/dsl";
import type { ScriptIssue } from "../signal/scriptError";
import { MAX_SCRIPT_BYTES, utf8ByteLength } from "../value-objects/scriptLimits";
import type { Node } from "./ast";
import { wrapCompiled } from "./compiledScript";
import { eraseTypes } from "./eraseTypes";
import { extractParams } from "./params";
import { validateScript } from "./validate";

// 保存策略版本时的静态校验 + 转译（ADR-0225 第 4 条，SIGLA-1870）：源码（TypeScript，Pine 风格 DSL）→ 一次给出全部问题
// （行列号从 1 起），或者产物 + 参数声明。纯函数，不执行脚本。产物格式与运行时约定见 `compiledScript.ts`。
// 解析按 ES module 严格模式（没有 HTML 注释这类只在 script 里成立的写法），不允许顶层 `return`。

export type CompileResult =
  | {
      readonly ok: true;
      readonly compiled: string;
      readonly params: readonly ParamDeclaration[];
    }
  | { readonly ok: false; readonly issues: readonly ScriptIssue[] };

/** 一次最多给这么多条问题（按位置排序后的前几条）。 */
const MAX_ISSUES = 20;

const TS_OPTIONS: ParserOptions = { sourceType: "module", plugins: ["typescript"] };
const JS_OPTIONS: ParserOptions = { sourceType: "module" };

interface BabelSyntaxError {
  readonly message: string;
  readonly loc?: { readonly line: number; readonly column: number };
}

function syntaxIssue(error: unknown, lineOffset = 0): ScriptIssue {
  const { message, loc } = error as BabelSyntaxError;
  return {
    line: Math.max(1, (loc?.line ?? 1) + lineOffset),
    column: (loc?.column ?? 0) + 1,
    // Babel 在消息尾巴上带 `(行:列)`，位置已经单独给了。
    message: `syntax error: ${String(message).replace(/\s*\(\d+:\d+\)$/, "")}`,
  };
}

function parseProgram(source: string, options: ParserOptions): Node | ScriptIssue {
  try {
    return parse(source, options).program;
  } catch (error) {
    return syntaxIssue(error);
  }
}

/**
 * 兜底：把产物包成模块再解析一遍，必须正好是一个默认导出的函数、并覆盖整段——擦除出错或源码想闭合外层函数
 * （`} export …`）都会在这里现形。位置换回源码（产物第 1 行是函数头）。
 */
function verifyCompiled(compiled: string): ScriptIssue | null {
  const moduleText = `export default ${compiled}`;
  let program: Node;
  try {
    program = parse(moduleText, JS_OPTIONS).program;
  } catch (error) {
    return syntaxIssue(error, -1);
  }
  const [only, ...rest] = program.type === "Program" ? program.body : [];
  const wellFormed =
    rest.length === 0 &&
    only?.type === "ExportDefaultDeclaration" &&
    only.declaration.type === "FunctionDeclaration" &&
    only.declaration.end === moduleText.length;
  return wellFormed
    ? null
    : {
        line: 1,
        column: 1,
        message: "this script could not be compiled; simplify the TypeScript syntax",
      };
}

/** `structured`：结构化策略编译出的源码（SIG-202），放行编译器生成的指标命名空间钩子；手写脚本一律不放行。 */
export function compileScript(
  source: string,
  options: { readonly structured?: boolean } = {},
): CompileResult {
  const bytes = utf8ByteLength(source);
  if (bytes > MAX_SCRIPT_BYTES) {
    return {
      ok: false,
      issues: [
        {
          line: 1,
          column: 1,
          message: `the script is ${bytes} bytes; the limit is ${MAX_SCRIPT_BYTES} bytes`,
        },
      ],
    };
  }
  const program = parseProgram(source, TS_OPTIONS);
  if (!("type" in program)) return { ok: false, issues: [program] };

  const extraction = extractParams(program);
  const erased = eraseTypes(source, program);
  const validation = validateScript(
    program,
    extraction.acceptedInputCallees,
    options.structured === true,
  );
  const issues = [...extraction.issues, ...erased.issues, ...validation.issues]
    .sort((a, b) => a.line - b.line || a.column - b.column)
    .slice(0, MAX_ISSUES);
  if (issues.length > 0) return { ok: false, issues };

  const compiled = wrapCompiled(erased.code, validation.candleReads);
  const broken = verifyCompiled(compiled);
  if (broken !== null) return { ok: false, issues: [broken] };
  return { ok: true, compiled, params: extraction.params };
}
