import type { Node } from "@babel/types";

import type { ScriptIssue } from "../signal/scriptError";
import { endOf, forEachChild, issueAt, startOf, TYPE_KEYS } from "./ast";

// TypeScript → JS：只支持「可直接擦除」的类型语法（同 Node 的 type stripping / TS `erasableSyntaxOnly`）。擦除 = 把类型那段
// 字符换成空格（换行保留），转译产物和源码逐行逐列对齐，运行时出错的栈帧位置不用 source map 就能换回源码位置。
// 要生成代码才能表达的语法（enum、namespace、参数属性…）和容易擦出歧义的写法（`<T>x` 断言）直接拒绝。

const NOT_ERASABLE: Readonly<Record<string, string>> = {
  TSEnumDeclaration: "`enum` is not supported in strategy scripts: use a plain object",
  TSModuleDeclaration: "`namespace` is not supported in strategy scripts",
  TSImportEqualsDeclaration: "`import =` is not allowed: strategy scripts cannot load modules",
  TSExportAssignment: "`export =` is not allowed in strategy scripts",
  TSNamespaceExportDeclaration: "`export as namespace` is not allowed in strategy scripts",
  TSParameterProperty: "parameter properties are not supported in strategy scripts",
  TSTypeAssertion: "`<T>value` assertions are not supported: write `value as T`",
  TSInstantiationExpression: "instantiation expressions are not supported in strategy scripts",
  TSDeclareFunction:
    "function overloads and `declare function` are not supported in strategy scripts",
  Decorator: "decorators are not supported in strategy scripts",
};

const LINE_BREAKS = new Set(["\n", "\r", "\u2028", "\u2029"]);

/** 整条语句只有类型。 */
const TYPE_DECLARATIONS = new Set(["TSTypeAliasDeclaration", "TSInterfaceDeclaration"]);

export interface ErasedSource {
  readonly code: string;
  readonly issues: ScriptIssue[];
}

function isBlank(char: string | undefined): boolean {
  return char !== undefined && /\s/.test(char);
}

class TypeEraser {
  readonly issues: ScriptIssue[] = [];
  private readonly ranges: (readonly [number, number])[] = [];
  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  erase(program: Node): ErasedSource {
    this.visit(program);
    // 按 UTF-16 单元擦：Babel 的 start / end 是 UTF-16 偏移（按码点展开会错位）。换行留着，行号才不变。
    const units = this.source.split("");
    for (const [from, to] of this.ranges) {
      for (let index = from; index < to; index += 1) {
        const unit = units[index];
        if (unit !== undefined && !LINE_BREAKS.has(unit)) units[index] = " ";
      }
    }
    return { code: units.join(""), issues: this.issues };
  }

  private visit(node: Node): void {
    const notErasable = NOT_ERASABLE[node.type];
    if (notErasable !== undefined) {
      this.issues.push(issueAt(node, notErasable));
      return;
    }
    if (TYPE_DECLARATIONS.has(node.type)) {
      this.blank(startOf(node), endOf(node));
      return;
    }
    switch (node.type) {
      case "VariableDeclaration":
        if (node.declare === true) {
          this.issues.push(issueAt(node, "`declare` is not supported in strategy scripts"));
          return;
        }
        break;
      case "VariableDeclarator":
        if (node.definite === true && node.id.type === "Identifier") {
          this.blankMarker(node.id, startOf(node.id) + node.id.name.length, "!");
        }
        break;
      case "Identifier":
        if (node.name === "this" && node.typeAnnotation) {
          this.issues.push(
            issueAt(node, "`this` parameters are not supported in strategy scripts"),
          );
          return;
        }
        if (node.optional === true) this.blankMarker(node, startOf(node) + node.name.length, "?");
        break;
      case "TSAsExpression":
      case "TSSatisfiesExpression":
        this.blankKeyword(node, node.type === "TSAsExpression" ? "as" : "satisfies");
        this.visit(node.expression);
        return;
      case "TSNonNullExpression":
        this.blank(endOf(node) - 1, endOf(node));
        this.visit(node.expression);
        return;
      default:
        break;
    }
    forEachChild(node, (child, key) => {
      if (TYPE_KEYS.has(key)) this.blank(startOf(child), endOf(child));
      else this.visit(child);
    });
  }

  /** `x as T` / `x satisfies T`：从关键字起抹到表达式末尾（不能从 `expression.end` 起：括号不算在它的范围里）。 */
  private blankKeyword(
    node: Extract<Node, { type: "TSAsExpression" | "TSSatisfiesExpression" }>,
    keyword: string,
  ): void {
    let index = startOf(node.typeAnnotation);
    while (index > 0 && isBlank(this.source[index - 1])) index -= 1;
    const keywordStart = index - keyword.length;
    if (this.source.slice(keywordStart, index) !== keyword) {
      this.issues.push(
        issueAt(node, `this \`${keyword}\` expression is not supported in strategy scripts`),
      );
      return;
    }
    this.blank(keywordStart, endOf(node));
  }

  /** 标识符后面跟着的单个标记（可选参数的 `?`、明确赋值的 `!`），中间可以有空白。 */
  private blankMarker(node: Node, from: number, marker: string): void {
    let index = from;
    while (isBlank(this.source[index])) index += 1;
    if (this.source[index] === marker) this.blank(index, index + 1);
    else
      this.issues.push(
        issueAt(node, "this TypeScript syntax is not supported in strategy scripts"),
      );
  }

  private blank(from: number, to: number): void {
    if (to > from) this.ranges.push([from, to]);
  }
}

export function eraseTypes(source: string, program: Node): ErasedSource {
  return new TypeEraser(source).erase(program);
}
