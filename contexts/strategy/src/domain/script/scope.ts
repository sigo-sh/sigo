import type { Identifier } from "@babel/types";

// 静态校验的作用域解析：判断一个标识符引用是不是「没在任何外层作用域里声明过」的全局名。
// 引用先挂在当前作用域，离开作用域时才解析（同作用域里后声明的也算——提升、TDZ 不影响「是不是全局」）；解析不了的交给外层，
// 到顶层还解析不了的就是自由变量。`var` 声明在最近的函数作用域，其余声明（let / const / 函数 / 参数 / catch）在当前作用域。

interface Scope {
  readonly parent: Scope | null;
  readonly isFunction: boolean;
  readonly declared: Set<string>;
  readonly pending: Identifier[];
}

export class ScopeTracker {
  private current: Scope | null = null;
  private readonly unresolved: Identifier[] = [];

  enter(isFunction: boolean): void {
    this.current = {
      parent: this.current,
      isFunction,
      declared: new Set(),
      pending: [],
    };
  }

  exit(): void {
    const scope = this.requireScope();
    const outer = scope.parent?.pending ?? this.unresolved;
    for (const reference of scope.pending) {
      if (!scope.declared.has(reference.name)) outer.push(reference);
    }
    this.current = scope.parent;
  }

  declare(name: string, kind: "var" | "lexical"): void {
    let scope = this.requireScope();
    if (kind === "var") {
      while (!scope.isFunction && scope.parent !== null) scope = scope.parent;
    }
    scope.declared.add(name);
  }

  reference(identifier: Identifier): void {
    this.requireScope().pending.push(identifier);
  }

  /** 全部作用域退出之后：没被任何声明解析掉的引用（自由变量）。 */
  freeReferences(): readonly Identifier[] {
    if (this.current !== null) throw new Error("scopes are still open");
    return this.unresolved;
  }

  private requireScope(): Scope {
    if (this.current === null) throw new Error("no open scope");
    return this.current;
  }
}
