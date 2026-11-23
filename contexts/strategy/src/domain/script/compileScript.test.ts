import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { locateCompiledError } from "./compiledScript";
import { compileScript } from "./compileScript";

// 保存时的静态校验与转译（ADR-0225 第 4 条，SIGLA-1870）：只测外部行为——给源码，看拿到的产物 / 参数声明 / 出错位置。

function issuesOf(source: string) {
  const result = compileScript(source);
  if (result.ok) throw new Error("expected the script to be rejected");
  return result.issues;
}

function compiledOf(source: string): string {
  const result = compileScript(source);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.compiled;
}

/** 按 V8 的方式加载产物（带文件名，栈帧和沙箱里一样是 `<文件名>:行:列`），注入替身 DSL 跑一遍。 */
function runCompiled(source: string, dsl: Record<string, unknown>, fileName = "versions/v1.js") {
  const fn = runInNewContext(`(${compiledOf(source)})`, {}, { filename: fileName }) as (
    ...args: unknown[]
  ) => void;
  const names = ["input", "ta", "strategy", "open", "high", "low", "close", "volume", "state"];
  fn(...names.map((name) => dsl[name]));
}

describe("compileScript：合法脚本", () => {
  it("取出顶层 input.* 的参数声明（按源码顺序）", () => {
    const result = compileScript(
      [
        'const length = input.int("RSI length", 14, { minval: 2, maxval: 100 });',
        'const level = input.float("Oversold level", 30.5);',
        'const shortSide = input.bool("Allow shorts", false);',
        "const rsi = ta.rsi(close, length);",
      ].join("\n"),
    );
    expect(result.ok && result.params).toEqual([
      { kind: "int", title: "RSI length", defval: 14, minval: 2, maxval: 100 },
      { kind: "float", title: "Oversold level", defval: 30.5 },
      { kind: "bool", title: "Allow shorts", defval: false },
    ]);
  });

  it("负数字面量与模板字符串标题", () => {
    const result = compileScript("const offset = input.float(`Offset`, -1.5, { minval: -10 });");
    expect(result.ok && result.params).toEqual([
      { kind: "float", title: "Offset", defval: -1.5, minval: -10 },
    ]);
  });

  it("可擦除的 TypeScript 类型照常运行", () => {
    const calls: unknown[] = [];
    runCompiled(
      [
        "type Side = 'long' | 'short';",
        "interface Plan { side: Side; reason?: string }",
        "function pick<T>(value: T, fallback?: T): T { return value ?? (fallback as T); }",
        "const plan: Plan = { side: pick<Side>('long') };",
        "let level!: number;",
        "level = close.at(0)! satisfies number;",
        "const half = (x: number): number => x / 2;",
        "strategy.entry('a', plan.side, { qty: half(level) });",
      ].join("\n"),
      {
        close: { at: () => 10 },
        strategy: { entry: (...args: unknown[]) => calls.push(args) },
      },
    );
    expect(calls).toEqual([["a", "long", { qty: 5 }]]);
  });

  it("产物与源码逐行对齐：运行时出错的栈帧换回源码行列", () => {
    let caught: unknown;
    try {
      runCompiled("const a: number = 1;\nconst b: any = null;\n  b.call(a);", {});
    } catch (error) {
      caught = error;
    }
    // V8 指向出错的那次属性访问（`b.call` 的 `call`）。
    expect(locateCompiledError(caught, "versions/v1.js")).toEqual({ line: 3, column: 5 });
  });
});

describe("compileScript：拒绝越界的写法并给出位置", () => {
  it("网络访问", () => {
    expect(issuesOf('const a = 1;\n  fetch("https://example.com");')).toEqual([
      {
        line: 2,
        column: 3,
        message: "`fetch` is not available in strategy scripts: they cannot access the network",
      },
    ]);
  });

  it.each([
    ['import x from "y";', 1, 1, "`import` is not allowed"],
    ['const m = import("cloudflare:workers");', 1, 11, "dynamic `import()` is not allowed"],
    ["export const x = 1;", 1, 1, "`export` is not allowed"],
    ["const t = Date.now();", 1, 11, "`Date` is not available"],
    ["const r = Math.random();", 1, 11, "`Math.random` is not available"],
    ['const r = Math["random"]();', 1, 11, "`Math.random` is not available"],
    ["const { random } = Math;", 1, 9, "`Math.random` is not available"],
    ['const v = eval("1");', 1, 11, "`eval` is not available"],
    ['const f = new Function("return 1");', 1, 15, "`Function` is not available"],
    ['const f = (() => 0).constructor("return 1");', 1, 21, "accessing `constructor`"],
    ['const p = ({})["__proto__"];', 1, 16, "accessing `__proto__`"],
    ["const n = performance.now();", 1, 11, "`performance` is not available"],
    ["crypto.getRandomValues(new Uint8Array(1));", 1, 1, "`crypto` is not available"],
    ["globalThis.fetch;", 1, 1, "`globalThis` is not available"],
    ["setTimeout(() => 0, 1);", 1, 1, "`setTimeout` is not available"],
    ["console.log(close.at(0));", 1, 1, "`console` is not available"],
    ["async function f() {}", 1, 1, "async functions"],
    ["function* g() {}", 1, 1, "async functions"],
    ["class A {}", 1, 1, "classes are not supported"],
    ["enum Side { Long }", 1, 1, "`enum` is not supported"],
    ["namespace N {}", 1, 1, "`namespace` is not supported"],
    ["declare const fetch: unknown;", 1, 1, "`declare` is not supported"],
    ["const x = <number>close.at(0);", 1, 11, "`<T>value` assertions are not supported"],
    ["const close = 1;", 1, 7, "`close` is provided by the platform and cannot be redeclared"],
    ["state = {};", 1, 1, "`state` is provided by the platform and cannot be reassigned"],
    ['const i = input;\nconst n = i.int("A", 1);', 1, 11, "`input` can only be used as"],
    ['if (close.at(0) > 1) { const n = input.int("A", 1); }', 1, 34, "`input` can only be used as"],
    ["function f(Promise) {}\nPromise.resolve();", 2, 1, "`Promise` is not available"],
    ["{ const Reflect = 1; }\nReflect.ownKeys({});", 2, 1, "`Reflect` is not available"],
    ["const M = Math;", 1, 11, "`Math` can only be used as"],
    ['const f = Math["ran" + "dom"];', 1, 11, "`Math` can only be used as"],
    ["Object.getOwnPropertyDescriptor(Math, 'max');", 1, 33, "`Math` can only be used as"],
    ["return;", 1, 1, "syntax error: 'return' outside of function"],
    ["const a = (;", 1, 12, "syntax error: Unexpected token"],
    ["}\nexport default 1;\nfunction rest() {", 1, 1, "syntax error"],
  ] as const)("%s", (source, line, column, message) => {
    const [first] = issuesOf(source);
    expect(first).toMatchObject({ line, column });
    expect(first?.message).toContain(message);
  });

  it.each([
    ["const n = input.int(title, 14);", "takes a string literal title"],
    ['const n = input.int("Length", 14.5);', "the default must be an integer"],
    ['const n = input.int("Length", 1, { minval: 2 });', "outside [2, ∞]"],
    ['const n = input.float("Length", 1, { step: 2 });', "takes a string literal title"],
    ['const b = input.bool("Flag", 1);', "boolean literal default"],
    [
      'const a = input.int("A", 1);\nconst b = input.float("A", 2);',
      'input "A" is declared more than once',
    ],
  ] as const)("参数写法：%s", (source, message) => {
    expect(
      issuesOf(source)
        .map((issue) => issue.message)
        .join("\n"),
    ).toContain(message);
  });

  it("一次给出全部问题，按位置排序", () => {
    const issues = issuesOf("const t = Date.now();\nfetch(t);\nconst r = Math.random();");
    expect(issues.map((issue) => [issue.line, issue.column])).toEqual([
      [1, 11],
      [2, 1],
      [3, 11],
    ]);
  });

  it("脚本超过 64 KB", () => {
    const source = `// ${"x".repeat(64 * 1024)}`;
    expect(issuesOf(source)).toEqual([
      { line: 1, column: 1, message: "the script is 65539 bytes; the limit is 65536 bytes" },
    ]);
  });

  it("按作用域解析：局部变量、参数、var 提升、块内函数都算声明过", () => {
    const result = compileScript(
      [
        "function double(value: number) { var twice = value * 2; return twice; }",
        "for (let index = 0; index < 2; index += 1) { const half = index / 2; }",
        "try { double(1); } catch (error) { const message = String(error); }",
        "if (true) { function local() { return hoisted; } var hoisted = local; }",
        "const peak = Math.max(1, double(2));",
      ].join("\n"),
    );
    expect(result.ok ? [] : result.issues).toEqual([]);
  });

  it("注释和类型里出现的名字不算用到", () => {
    const result = compileScript(
      "// fetch(Date.now())\nlet stamp: Date | null = null;\nstamp = null;",
    );
    expect(result.ok).toBe(true);
  });
});
