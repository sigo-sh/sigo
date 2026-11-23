import { DSL_GLOBALS } from "../signal/dsl";

// 策略脚本能用的全局名（静态校验的白名单，ADR-0225 第 4 条）：DSL 注入的名字 + 纯计算用的 ECMAScript 内建。
// 其余一律拒绝——白名单而不是黑名单：时间、随机数、网络有太多旁路（`Intl`、`File.lastModified`…，SIGLA-1865 FINDINGS §3）。
// 沙箱屏蔽层的运行时白名单必须是它的超集（apps/strategy `sandbox/guest/prelude.ts`，有测试比对）。

/** 纯计算内建：没有时间、随机数、I/O、代码生成，也碰不到全局对象。 */
export const SCRIPT_BUILTINS = [
  "Math",
  "Number",
  "Boolean",
  "String",
  "Array",
  "Object",
  "JSON",
  "Map",
  "Set",
  "Error",
  "TypeError",
  "RangeError",
  "isNaN",
  "isFinite",
  "parseFloat",
  "parseInt",
  "NaN",
  "Infinity",
  "undefined",
] as const;

export const SCRIPT_GLOBALS: ReadonlySet<string> = new Set<string>([
  ...DSL_GLOBALS,
  ...SCRIPT_BUILTINS,
]);

const REASONS: readonly (readonly [string, readonly string[]])[] = [
  [
    "they cannot access the network",
    [
      "fetch",
      "connect",
      "WebSocket",
      "XMLHttpRequest",
      "EventSource",
      "Request",
      "Response",
      "Headers",
      "navigator",
      "caches",
    ],
  ],
  [
    "they must be deterministic and cannot read the clock",
    ["Date", "performance", "Temporal", "Intl"],
  ],
  [
    "they cannot schedule work",
    ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "queueMicrotask", "scheduler"],
  ],
  ["they must be deterministic and cannot use randomness", ["crypto"]],
  ["code generation is not allowed", ["eval", "Function", "WebAssembly"]],
  ["the global object is not accessible", ["globalThis", "self", "window", "global"]],
  ["they cannot load modules", ["require", "module", "exports"]],
  ["the runtime environment is not accessible", ["process", "console"]],
  ["use rest parameters instead", ["arguments"]],
];

const REASON_BY_NAME = new Map(
  REASONS.flatMap(([reason, names]) => names.map((name) => [name, reason] as const)),
);

/** 用了白名单外的全局名时给 AI 看的原因。 */
export function unavailableGlobalMessage(name: string): string {
  const reason = REASON_BY_NAME.get(name);
  return reason === undefined
    ? `\`${name}\` is not available in strategy scripts`
    : `\`${name}\` is not available in strategy scripts: ${reason}`;
}
