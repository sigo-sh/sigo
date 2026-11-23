/* eslint-disable @typescript-eslint/no-empty-function -- 空函数只用来取语法可达的内建原型 */
// 沙箱屏蔽层（第二道防线，ADR-0227 第 3 条；写法照 SIGLA-1865 FINDINGS §3 实测可行的那版）：打包成 Dynamic Worker 里的
// `prelude.js`，在引擎包之后、任何版本模块之前求值。
// 1. 白名单：`globalThis` 及其原型链上白名单外的全局名，自有的删掉、继承的用不可写不可配的 undefined 遮蔽（不改共享原型）；
//    删不掉也遮不住就让整个 Worker 起不来（fail closed）。
// 2. `Math.random` 换成抛错桩。
// 3. harden：冻结白名单内建、它们的 prototype、语法可达的内建原型，最后冻结 `globalThis`——同一个包里的版本互相污染不了。
// 本模块不导出任何东西、也不在闭包里留被删掉的能力：版本模块就算拿到它（静态校验已经禁了 import）也拿不回去。
import { PRELUDE_GLOBALS } from "./preludeGlobals";

const scope = globalThis as unknown as Record<string, unknown>;

const names = new Set<string>();
for (
  let target: object | null = globalThis;
  target !== null && target !== Object.prototype;
  target = Object.getPrototypeOf(target) as object | null
) {
  for (const key of Reflect.ownKeys(target)) if (typeof key === "string") names.add(key);
}

// Reflect 版的删除 / 定义失败时返回 false 而不是抛错：删不掉（不可配置）就遮蔽，遮不住由最后的检查兜住。
for (const name of names) {
  if (PRELUDE_GLOBALS.has(name)) continue;
  if (Object.hasOwn(globalThis, name)) Reflect.deleteProperty(globalThis, name);
  if (name in globalThis) {
    Reflect.defineProperty(globalThis, name, {
      value: undefined,
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }
  if (scope[name] !== undefined) throw new Error(`sandbox prelude could not remove ${name}`);
}

Object.defineProperty(Math, "random", {
  value: function random() {
    throw new TypeError("Math.random is not available in strategy scripts");
  },
  writable: false,
  enumerable: false,
  configurable: false,
});

const frozen = new Set<unknown>();
function freeze(value: unknown): void {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return;
  if (frozen.has(value)) return;
  frozen.add(value);
  Object.freeze(value);
  if (typeof value === "function") freeze((value as { prototype?: unknown }).prototype);
}
for (const name of PRELUDE_GLOBALS) if (name !== "globalThis") freeze(scope[name]);
freeze(Object.getPrototypeOf(async function () {}));
freeze(Object.getPrototypeOf(function* () {}));
freeze(Object.getPrototypeOf(async function* () {}));
freeze(Object.getPrototypeOf([][Symbol.iterator]()));
freeze(Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())));
Object.freeze(globalThis);
/* eslint-enable @typescript-eslint/no-empty-function -- 与文件头的 disable 成对 */
