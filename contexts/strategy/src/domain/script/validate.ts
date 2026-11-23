import type { Identifier } from "@babel/types";

import {
  CANDLE_OBSERVATION_FIELDS,
  CANDLE_OBSERVATION_INTERVALS,
  CandleReadBudget,
  isFundingField,
  isMarketObservationField,
  isUtcCandleField,
  type CandleRead,
} from "../signal/candleObservation";
import { DSL_GLOBALS } from "../signal/dsl";
import { MAX_BARS_BACK } from "../signal/runtime";
import type { ScriptIssue } from "../signal/scriptError";
import { TA_SCOPE_HOOK } from "../signal/ta";
import { RunConfigSchema } from "../value-objects/runConfig";
import { forEachChild, issueAt, staticString, TYPE_KEYS, type Node } from "./ast";
import { SCRIPT_GLOBALS, unavailableGlobalMessage } from "./globals";
import { ScopeTracker } from "./scope";

// 静态校验（ADR-0225 第 4 条，SIGLA-1865 FINDINGS「静态校验必须挡的」）：运行时挡不住的只能靠这一层——`import()` 能拿到
// `cloudflare:workers`（`abortIsolate` 等）；其余（时间、随机数、网络、代码生成）沙箱屏蔽层还有第二道，这里拦是为了给 AI
// 可读的错误和位置。全局名按作用域解析（`scope.ts`）后对白名单；TypeScript 专有语法的取舍在 `eraseTypes.ts`。

const MODULES = "strategy scripts cannot load modules";
const ASYNC = "async functions, `await` and generators are not supported in strategy scripts";
const CLASSES = "classes are not supported in strategy scripts";
const MATH_RANDOM = "`Math.random` is not available: strategy scripts must be deterministic";
const MATH_USAGE = "`Math` can only be used as `Math.<name>` (e.g. `Math.max(a, b)`)";
const INPUT_USAGE =
  "`input` can only be used as `const name = input.int(...)` (or `input.float` / `input.bool`) at the top level, with literal arguments";
const CANDLE_USAGE =
  '`candle` requires four literals: candle("close", "BTC", "4h", 0). Use null for the run coin or interval, and a barsAgo integer from 0 to 5000. Funding and minute market fields use a null interval. UTC fields use null, null, 0.';

function candleReadOf(args: readonly Node[]): CandleRead | null {
  const [field, coin, interval, barsAgo] = args;
  if (args.length !== 4 || field?.type !== "StringLiteral") return null;
  const fieldName = CANDLE_OBSERVATION_FIELDS.find((name) => name === field.value);
  if (fieldName === undefined) return null;
  const coinName =
    coin?.type === "StringLiteral"
      ? RunConfigSchema.shape.coin.safeParse(coin.value).data
      : undefined;
  if (coinName === undefined && coin?.type !== "NullLiteral") return null;
  const timeframe =
    interval?.type === "StringLiteral"
      ? CANDLE_OBSERVATION_INTERVALS.find((value) => value === interval.value)
      : undefined;
  if (timeframe === undefined && interval?.type !== "NullLiteral") return null;
  if ((isFundingField(fieldName) || isMarketObservationField(fieldName)) && timeframe !== undefined)
    return null;
  if (
    barsAgo?.type !== "NumericLiteral" ||
    !Number.isInteger(barsAgo.value) ||
    barsAgo.value < 0 ||
    barsAgo.value > MAX_BARS_BACK
  )
    return null;
  if (
    isUtcCandleField(fieldName) &&
    (coinName !== undefined || timeframe !== undefined || barsAgo.value !== 0)
  )
    return null;
  return [fieldName, coinName ?? null, timeframe ?? null, barsAgo.value];
}

const UNSUPPORTED_SYNTAX: Readonly<Record<string, string>> = {
  ImportDeclaration: `\`import\` is not allowed: ${MODULES}`,
  ExportNamedDeclaration: `\`export\` is not allowed: ${MODULES}`,
  ExportDefaultDeclaration: `\`export\` is not allowed: ${MODULES}`,
  ExportAllDeclaration: `\`export\` is not allowed: ${MODULES}`,
  Import: `dynamic \`import()\` is not allowed: ${MODULES}`,
  ImportExpression: `dynamic \`import()\` is not allowed: ${MODULES}`,
  MetaProperty: "`import.meta` and `new.target` are not allowed in strategy scripts",
  AwaitExpression: ASYNC,
  YieldExpression: ASYNC,
  ClassDeclaration: CLASSES,
  ClassExpression: CLASSES,
  DebuggerStatement: "`debugger` is not allowed in strategy scripts",
  WithStatement: "`with` is not allowed in strategy scripts",
};

/** TypeScript 的类型声明：没有运行时语义，整段不进校验（擦除与不支持的写法由 `eraseTypes.ts` 处理）。 */
const TYPE_ONLY_NODES = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
  "TSEnumDeclaration",
  "TSModuleDeclaration",
  "TSImportEqualsDeclaration",
  "TSExportAssignment",
  "TSNamespaceExportDeclaration",
  "TSParameterProperty",
]);

/** 开新的块级作用域的语句（函数作用域在 `visitFunction` 里开）。 */
const BLOCK_SCOPES = new Set([
  "BlockStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "SwitchStatement",
  "CatchClause",
]);

/** 碰到就能摸到原型链 / 构造器（`(()=>{}).constructor("…")`）的属性名。 */
const FORBIDDEN_PROPERTIES = new Set([
  "constructor",
  "prototype",
  "__proto__",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "caller",
  "callee",
]);

const DSL_NAMES: ReadonlySet<string> = new Set(DSL_GLOBALS);

type FunctionNode = Extract<
  Node,
  {
    type: "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression" | "ObjectMethod";
  }
>;

class ScriptWalker {
  private readonly issues: ScriptIssue[] = [];
  private readonly scopes = new ScopeTracker();
  /** `Math.<静态名>` 里的 `Math`：只有这种用法放行（取别名、当参数传都会绕过 `Math.random` 的检查）。 */
  private readonly mathMemberObjects = new Set<Node>();
  private readonly acceptedInputCallees: ReadonlySet<Node>;
  private readonly candleCallees = new Set<Node>();
  private readonly candleReads = new CandleReadBudget();

  /** 结构化策略编译出的脚本（SIG-202）：放行编译器生成的指标命名空间钩子。 */
  private readonly structured: boolean;

  constructor(acceptedInputCallees: ReadonlySet<Node>, structured: boolean) {
    this.acceptedInputCallees = acceptedInputCallees;
    this.structured = structured;
  }

  run(program: Node) {
    this.scopes.enter(true);
    this.visit(program);
    this.scopes.exit();
    for (const reference of this.scopes.freeReferences()) this.checkGlobal(reference);
    return { issues: this.issues, candleReads: this.candleReads.values() };
  }

  private checkGlobal(reference: Identifier): void {
    const { name } = reference;
    if (name === "input" && !this.acceptedInputCallees.has(reference)) {
      this.report(reference, INPUT_USAGE);
    } else if (name === "candle" && !this.candleCallees.has(reference)) {
      this.report(reference, CANDLE_USAGE);
    } else if (name === "Math" && !this.mathMemberObjects.has(reference)) {
      this.report(reference, MATH_USAGE);
    } else if (!SCRIPT_GLOBALS.has(name)) {
      this.report(reference, unavailableGlobalMessage(name));
    }
  }

  private visit(node: Node): void {
    const unsupported = UNSUPPORTED_SYNTAX[node.type];
    if (unsupported !== undefined) {
      this.report(node, unsupported);
      return;
    }
    if (TYPE_ONLY_NODES.has(node.type)) return;
    if (BLOCK_SCOPES.has(node.type)) {
      this.scopes.enter(false);
      this.visitNode(node);
      this.scopes.exit();
    } else {
      this.visitNode(node);
    }
  }

  private visitNode(node: Node): void {
    if (
      node.type === "CallExpression" &&
      node.callee.type === "Identifier" &&
      node.callee.name === "candle"
    )
      this.collectCandleRead(node);
    switch (node.type) {
      case "Identifier":
        // 只有引用位置的标识符会走到这里：属性名、标签、声明位置都在各自的分支里处理掉了。
        this.scopes.reference(node);
        return;
      case "MemberExpression":
      case "OptionalMemberExpression":
        this.visitMember(node);
        return;
      case "ObjectProperty":
        this.checkKey(node.key, node.computed);
        this.visit(node.value);
        return;
      case "LabeledStatement":
        this.visit(node.body);
        return;
      case "BreakStatement":
      case "ContinueStatement":
        return;
      case "VariableDeclaration":
        for (const declarator of node.declarations) {
          this.visitPattern(declarator.id, node.kind === "var" ? "var" : "lexical");
          if (declarator.init !== null && declarator.init !== undefined) {
            this.checkMathDestructuring(declarator.id, declarator.init);
            this.visit(declarator.init);
          }
        }
        return;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "ObjectMethod":
        this.visitFunction(node);
        return;
      case "CatchClause":
        if (node.param !== null && node.param !== undefined) {
          this.visitPattern(node.param, "lexical");
        }
        this.visit(node.body);
        return;
      case "AssignmentExpression":
        this.visitTarget(node.left);
        this.visit(node.right);
        return;
      case "UpdateExpression":
        this.visitTarget(node.argument);
        return;
      case "ForInStatement":
      case "ForOfStatement":
        if (node.type === "ForOfStatement" && node.await) this.report(node, ASYNC);
        if (node.left.type === "VariableDeclaration") this.visit(node.left);
        else this.visitTarget(node.left);
        this.visit(node.right);
        this.visit(node.body);
        return;
      default:
        forEachChild(node, (child, key) => {
          if (!TYPE_KEYS.has(key)) this.visit(child);
        });
    }
  }

  private collectCandleRead(node: Extract<Node, { type: "CallExpression" }>): void {
    const read = candleReadOf(node.arguments);
    if (read === null) return;
    this.candleCallees.add(node.callee);
    const error = this.candleReads.add(read);
    if (error !== null) this.report(node, error);
  }

  private visitMember(
    node: Extract<Node, { type: "MemberExpression" | "OptionalMemberExpression" }>,
  ): void {
    const name = node.computed ? staticString(node.property) : this.nameOf(node.property);
    if (node.object.type === "Identifier" && node.object.name === "Math") {
      if (name === "random") this.report(node, MATH_RANDOM);
      // 计算出来的属性名查不了 `random`：只放行字面量。
      if (name !== null) this.mathMemberObjects.add(node.object);
    }
    if (
      !this.structured &&
      node.object.type === "Identifier" &&
      node.object.name === "ta" &&
      name === TA_SCOPE_HOOK
    ) {
      this.report(node, `\`ta.${TA_SCOPE_HOOK}\` is reserved for compiled structured strategies`);
    }
    this.visit(node.object);
    this.checkKey(node.property, node.computed);
  }

  private visitFunction(node: FunctionNode): void {
    if (node.async || node.generator) this.report(node, ASYNC);
    if (node.type === "ObjectMethod") this.checkKey(node.key, node.computed);
    // 函数声明的名字属于外层作用域；函数表达式的名字只在它自己里面可见。
    if (node.type === "FunctionDeclaration" && node.id) this.bind(node.id, "lexical");
    this.scopes.enter(true);
    if (node.type === "FunctionExpression" && node.id) this.bind(node.id, "lexical");
    for (const param of node.params) this.visitPattern(param, "lexical");
    this.visit(node.body);
    this.scopes.exit();
  }

  /** 声明位置（变量、参数、catch）：登记绑定，只进默认值与计算键。 */
  private visitPattern(pattern: Node, kind: "var" | "lexical"): void {
    switch (pattern.type) {
      case "Identifier":
        this.bind(pattern, kind);
        return;
      case "ObjectPattern":
        for (const property of pattern.properties) {
          if (property.type === "RestElement") {
            this.visitPattern(property.argument, kind);
          } else {
            this.checkKey(property.key, property.computed);
            this.visitPattern(property.value, kind);
          }
        }
        return;
      case "ArrayPattern":
        for (const element of pattern.elements) {
          if (element !== null) this.visitPattern(element, kind);
        }
        return;
      case "AssignmentPattern":
        this.visitPattern(pattern.left, kind);
        this.visit(pattern.right);
        return;
      case "RestElement":
        this.visitPattern(pattern.argument, kind);
        return;
      default:
        this.visit(pattern);
    }
  }

  /** 赋值目标：标识符是被改写的引用（不许改 DSL 注入的名字），解构里的每一项同理。 */
  private visitTarget(target: Node): void {
    switch (target.type) {
      case "Identifier":
        if (DSL_NAMES.has(target.name)) {
          this.report(
            target,
            `\`${target.name}\` is provided by the platform and cannot be reassigned`,
          );
        }
        this.scopes.reference(target);
        return;
      case "ObjectPattern":
        for (const property of target.properties) {
          if (property.type === "RestElement") {
            this.visitTarget(property.argument);
          } else {
            this.checkKey(property.key, property.computed);
            this.visitTarget(property.value);
          }
        }
        return;
      case "ArrayPattern":
        for (const element of target.elements) if (element !== null) this.visitTarget(element);
        return;
      case "AssignmentPattern":
        this.visitTarget(target.left);
        this.visit(target.right);
        return;
      case "RestElement":
        this.visitTarget(target.argument);
        return;
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
        this.visitTarget(target.expression);
        return;
      default:
        this.visit(target);
    }
  }

  private bind(identifier: Identifier, kind: "var" | "lexical"): void {
    if (DSL_NAMES.has(identifier.name)) {
      this.report(
        identifier,
        `\`${identifier.name}\` is provided by the platform and cannot be redeclared`,
      );
    }
    this.scopes.declare(identifier.name, kind);
  }

  private checkKey(key: Node, computed: boolean): void {
    const name = computed ? staticString(key) : this.nameOf(key);
    if (name !== null && FORBIDDEN_PROPERTIES.has(name)) {
      this.report(key, `accessing \`${name}\` is not allowed in strategy scripts`);
    }
    if (computed) this.visit(key);
  }

  private checkMathDestructuring(id: Node, init: Node): void {
    if (id.type !== "ObjectPattern" || init.type !== "Identifier" || init.name !== "Math") return;
    for (const property of id.properties) {
      if (property.type === "ObjectProperty" && this.nameOf(property.key) === "random") {
        this.report(property, MATH_RANDOM);
      }
    }
  }

  private nameOf(key: Node): string | null {
    return key.type === "Identifier" ? key.name : staticString(key);
  }

  private report(node: Node, message: string): void {
    this.issues.push(issueAt(node, message));
  }
}

/**
 * 校验整份脚本，返回发现的问题（未排序）。`acceptedInputCallees` = 参数提取认可的那些 `input.*` 调用里的 `input` 标识符
 * （`params.ts`）；其余地方出现 `input` 一律报错。
 */
export function validateScript(
  program: Node,
  acceptedInputCallees: ReadonlySet<Node>,
  structured = false,
) {
  return new ScriptWalker(acceptedInputCallees, structured).run(program);
}
