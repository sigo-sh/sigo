import { describe, expect, it } from "vitest";

import { SCRIPT_BUILTINS } from "@sigla/strategy/server";

import { PRELUDE_GLOBALS } from "./guest/preludeGlobals";

// 两道防线的白名单要对得上（SIGLA-1870）：静态校验放行的内建，屏蔽层必须留着——否则脚本能保存、一跑就挂。
// 反过来不要求：屏蔽层多留的（Reflect、typed array…）是引擎包用的，脚本在静态校验那层就用不了。

describe("屏蔽层白名单", () => {
  it("覆盖静态校验放行的全部内建", () => {
    expect(SCRIPT_BUILTINS.filter((name) => !PRELUDE_GLOBALS.has(name))).toEqual([]);
  });

  it("不留时间、随机数、网络、代码生成与日志", () => {
    const forbidden = [
      "Date",
      "Intl",
      "Temporal",
      "crypto",
      "performance",
      "fetch",
      "WebAssembly",
      "eval",
      "console",
    ];
    expect(forbidden.filter((name) => PRELUDE_GLOBALS.has(name))).toEqual([]);
  });
});
