import { parse } from "@babel/parser";

import { forEachChild, issueAt, staticString, TYPE_KEYS, type Node } from "../script/ast";
import { compileScript } from "../script/compileScript";
import { DSL_GLOBALS } from "../signal/dsl";
import type { ScriptIssue } from "../signal/scriptError";
import { utf8ByteLength } from "../value-objects/scriptLimits";
import {
  MAX_CUSTOM_OBSERVATION_CODE_BYTES,
  type CustomObservationInput,
} from "./customObservationContent";

// 自定义观察点（SIG-202，spec §14.2 / §14.9）：AI 按所有者的经验写的一段确定性计算，是结构化策略里唯一用代码写的部分。
// 代码是 `function observe(inputs, memory) { … }` 的函数体：能读 DSL 的行情序列、`ta.*`、只读持仓，`inputs` 是策略绑给它的
// 其他观察点 / 参数的本根值，`memory` 是它自己跨 K 线的状态；`return` 一个数值或真 / 假。静态校验与策略脚本同一套（整段再随
// 编译出的策略脚本过一遍 `compileScript`），只在沙箱里执行；另外不许下单、不许碰策略的 `state` 和 `input.*`。

export {
  CUSTOM_OBSERVATION_OUTPUTS,
  CustomObservationContentSchema,
  CustomObservationInputSchema,
  MAX_CUSTOM_OBSERVATION_CODE_BYTES,
  MAX_CUSTOM_OBSERVATION_INPUTS,
  type CustomObservationContent,
  type CustomObservationInput,
  type CustomObservationOutput,
} from "./customObservationContent";

const STRATEGY_ORDER_METHODS = new Set(["entry", "close", "exit", "cancel"]);
/** `strategy` 只许按这两个只读持仓名直接取（取别名、解构、计算属性名都会绕过下单的检查，同 `Math.random`）。 */
const STRATEGY_READS = new Set(["position_size", "position_avg_price"]);
const STRATEGY_USAGE =
  "`strategy` can only be read as `strategy.position_size` or `strategy.position_avg_price` in custom observations";
/** 读行情 / 持仓的 DSL 全局名（「Reads」）：去掉参数声明、指标库和脚本状态。 */
const DATA_GLOBALS: readonly string[] = DSL_GLOBALS.filter(
  (name) => name !== "input" && name !== "ta" && name !== "state",
);

export type CustomCodeCheck =
  | {
      readonly ok: true;
      /** 代码直接读到的 DSL 行情 / 持仓全局名（按 DSL 顺序），给「Reads」用。 */
      readonly reads: readonly string[];
    }
  | { readonly ok: false; readonly issues: readonly ScriptIssue[] };

const HARNESS_HEADER = "function observe(inputs, memory) {";

/** 代码在校验外壳里从第 2 行开始：外壳的行号减一即代码的行号。 */
function codeLocation(issue: ScriptIssue): ScriptIssue {
  return { ...issue, line: Math.max(1, issue.line - 1) };
}

type MemberNode = Extract<Node, { type: "MemberExpression" | "OptionalMemberExpression" }>;

interface ReferenceVisitor {
  readonly identifier: (node: Extract<Node, { type: "Identifier" }>) => void;
  readonly member: (node: MemberNode) => void;
}

/**
 * 只走引用位置的标识符（属性名、对象键、标签不算）。DSL 注入的名字不能被重新声明（静态校验会拒绝），所以碰到的同名标识符
 * 一定是那个全局。
 */
function visitReferences(node: Node, visitor: ReferenceVisitor): void {
  switch (node.type) {
    case "Identifier":
      visitor.identifier(node);
      return;
    case "MemberExpression":
    case "OptionalMemberExpression":
      visitor.member(node);
      visitReferences(node.object, visitor);
      if (node.computed) visitReferences(node.property, visitor);
      return;
    case "ObjectProperty":
      if (node.computed) visitReferences(node.key, visitor);
      visitReferences(node.value, visitor);
      return;
    case "ObjectMethod":
      if (node.computed) visitReferences(node.key, visitor);
      for (const param of node.params) visitReferences(param, visitor);
      visitReferences(node.body, visitor);
      return;
    case "LabeledStatement":
      visitReferences(node.body, visitor);
      return;
    case "BreakStatement":
    case "ContinueStatement":
      return;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSInstantiationExpression":
      visitReferences(node.expression, visitor);
      return;
    default:
      if (node.type.startsWith("TS")) return;
      forEachChild(node, (child, key) => {
        if (!TYPE_KEYS.has(key)) visitReferences(child, visitor);
      });
  }
}

function memberName(node: MemberNode): string | null {
  if (node.computed) return staticString(node.property);
  return node.property.type === "Identifier" ? node.property.name : null;
}

function parseHarness(harness: string): Node | null {
  try {
    return parse(harness, { sourceType: "module", plugins: ["typescript"] }).program;
  } catch {
    // 语法错误由 compileScript 报。
    return null;
  }
}

/** 外壳之外多出来的语句（代码里提前闭合了函数）：报在第一条多出来的语句上。 */
function breakout(program: Node): ScriptIssue | null {
  const body = program.type === "Program" ? program.body : [];
  const [only, extra] = body;
  if (only?.type === "FunctionDeclaration" && extra === undefined) return null;
  return codeLocation(
    issueAt(
      extra ?? only ?? program,
      "Write only the body of the observation function; do not close it early",
    ),
  );
}

/**
 * 校验自定义观察点的代码：先套进 `function observe(inputs, memory) { … }` 走策略脚本的整套静态校验（白名单全局名、禁用语法），
 * 再检查观察点特有的限制。问题的行列号相对代码本身（从 1 起）。
 */
export function checkCustomObservationCode(
  code: string,
  inputs: readonly Pick<CustomObservationInput, "name">[],
): CustomCodeCheck {
  const bytes = utf8ByteLength(code);
  if (bytes > MAX_CUSTOM_OBSERVATION_CODE_BYTES) {
    return {
      ok: false,
      issues: [
        {
          line: 1,
          column: 1,
          message: `the code is ${bytes} bytes; the limit is ${MAX_CUSTOM_OBSERVATION_CODE_BYTES} bytes`,
        },
      ],
    };
  }
  const harness = `${HARNESS_HEADER}\n${code}\n}`;
  const compiled = compileScript(harness);
  const scriptIssues = compiled.ok ? [] : compiled.issues.map(codeLocation);
  const program = parseHarness(harness);
  if (program === null) return { ok: false, issues: scriptIssues };
  const escaped = breakout(program);
  if (escaped !== null) return { ok: false, issues: [escaped] };

  const issues: ScriptIssue[] = [];
  const reads = new Set<string>();
  const declared = new Set(inputs.map(({ name }) => name));
  /** 已经按 `strategy.<名字>` 判过的 `strategy` 标识符：合法的读，或已报过的下单 / 未知成员。 */
  const judgedStrategy = new Set<Node>();
  const report = (node: Node, message: string) => issues.push(codeLocation(issueAt(node, message)));
  visitReferences(program, {
    identifier(node) {
      if (node.name === "strategy" && !judgedStrategy.has(node)) {
        report(node, STRATEGY_USAGE);
      } else if (node.name === "state") {
        report(
          node,
          "use `memory` for this observation's own state; `state` belongs to the strategy",
        );
      } else if (node.name === "input") {
        report(
          node,
          "custom observations cannot declare parameters; bind strategy parameters to an input and read `inputs.<name>`",
        );
      } else if (DATA_GLOBALS.includes(node.name)) {
        reads.add(node.name);
      }
    },
    member(node) {
      if (node.object.type !== "Identifier") return;
      const name = memberName(node);
      if (node.object.name === "strategy") {
        judgedStrategy.add(node.object);
        if (name !== null && STRATEGY_ORDER_METHODS.has(name)) {
          report(
            node,
            `\`strategy.${name}\` is not available in custom observations: they only return a value, and rules place the orders`,
          );
        } else if (name === null || !STRATEGY_READS.has(name)) {
          report(node, STRATEGY_USAGE);
        }
      }
      if (node.object.name === "inputs" && name !== null && !declared.has(name)) {
        report(node, `\`inputs.${name}\` is not a declared input`);
      }
    },
  });
  // 自己的消息替掉 compileScript 在同一位置给 `input` 的通用说明。
  const positions = new Set(issues.map(({ line, column }) => `${line}:${column}`));
  const merged = [
    ...issues,
    ...scriptIssues.filter(({ line, column }) => !positions.has(`${line}:${column}`)),
  ].sort((a, b) => a.line - b.line || a.column - b.column);
  if (merged.length > 0) return { ok: false, issues: merged };
  return { ok: true, reads: DATA_GLOBALS.filter((name) => reads.has(name)) };
}
