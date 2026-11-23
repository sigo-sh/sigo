/* eslint-disable @typescript-eslint/no-empty-function -- 空函数只用来取内建原型 */
// 验收 3：模块层屏蔽（第二道防线）。
// 做法：在用户模块求值之前，把 globalThis（含原型链）上「白名单之外」的全局一律删除或遮蔽，
// Math.random 换成抛错桩；可选 harden 冻结原生对象，防同一 isolate 内多个版本互相污染。
// 注意：本模块不导出、也不在闭包里保留任何被移除的能力（Date / crypto / performance …），
// 否则用户模块 import 本模块就能拿回去。
import cfg from "./prelude-config.json";

// 纯计算需要的 ECMAScript 内建 + console。刻意不放：
// Date / Intl / Temporal（时间）、crypto / Math.random（随机）、performance / scheduler / setTimeout（时钟）、
// WeakRef / FinalizationRegistry（可观测 GC → 不确定）、WebAssembly、fetch / Request / Response / File / Blob 等 Web API。
const ALLOW = new Set([
  "globalThis",
  "Object",
  "Function",
  "Array",
  "Number",
  "Boolean",
  "String",
  "Symbol",
  "BigInt",
  "Math",
  "JSON",
  "Reflect",
  "Proxy",
  "Promise",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "RegExp",
  "Iterator",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
  "AggregateError",
  "ArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "parseFloat",
  "parseInt",
  "isFinite",
  "isNaN",
  "Infinity",
  "NaN",
  "undefined",
  "encodeURI",
  "encodeURIComponent",
  "decodeURI",
  "decodeURIComponent",
  "console",
]);

export const report = { removed: [], shadowed: [], failed: [], kept: [], harden: !!cfg.harden };

// 收集 globalThis 及其原型链（到 Object.prototype 之前）上的全部字符串键
const names = new Set();
for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
  for (const k of Reflect.ownKeys(o)) if (typeof k === "string") names.add(k);
}

for (const k of names) {
  if (ALLOW.has(k)) {
    report.kept.push(k);
    continue;
  }
  // 自有属性先删；删不掉或来自原型链的，用不可写不可配的 undefined 遮蔽（不改共享原型，避免误伤平台内部）
  if (Object.prototype.hasOwnProperty.call(globalThis, k)) {
    try {
      delete globalThis[k];
    } catch {
      /* 非可配置属性在严格模式下抛错，落到下面遮蔽 */
    }
  }
  if (k in globalThis) {
    try {
      Object.defineProperty(globalThis, k, {
        value: undefined,
        writable: false,
        enumerable: false,
        configurable: false,
      });
      report.shadowed.push(k);
    } catch (e) {
      report.failed.push(`${k}: ${e?.message}`);
    }
  } else {
    report.removed.push(k);
  }
}

// Math 是白名单对象，单独拿掉 random
Object.defineProperty(Math, "random", {
  value: function random() {
    throw new TypeError("Math.random 在策略脚本中不可用");
  },
  writable: false,
  enumerable: false,
  configurable: false,
});

if (cfg.harden) {
  // 简化版 lockdown：冻结白名单内建及其 prototype，再冻结 globalThis
  const frozen = new Set();
  const freeze = (v) => {
    if ((typeof v !== "object" && typeof v !== "function") || v === null || frozen.has(v)) return;
    frozen.add(v);
    Object.freeze(v);
    if (typeof v === "function" && v.prototype) freeze(v.prototype);
  };
  for (const k of ALLOW) if (k !== "globalThis") freeze(globalThis[k]);
  // 语法可达、但不挂在全局上的内建
  freeze(Object.getPrototypeOf(async function () {}));
  freeze(Object.getPrototypeOf(function* () {}));
  freeze(Object.getPrototypeOf(async function* () {}));
  freeze(Object.getPrototypeOf([][Symbol.iterator]()));
  freeze(Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())));
  Object.freeze(globalThis);
  report.frozenCount = frozen.size;
}
/* eslint-enable @typescript-eslint/no-empty-function -- 与文件头的 disable 成对 */
