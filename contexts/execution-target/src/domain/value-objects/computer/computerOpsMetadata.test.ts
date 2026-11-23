import { describe, expect, it } from "vitest";

import {
  COMPUTER_OPS_FIELDS,
  computerCallOpsOf,
  computerEgressBytesOpsOf,
  computerEgressDeniedOpsOf,
  computerOpsMetadataOf,
  computerSettleOpsOf,
} from "./computerOpsMetadata";

// 运营元数据白名单（SIGLA-2207，ADR-0258 §4 §6）：字段只有调用次数（一条日志 = 一次）、耗时、退出码、错误码、出网被拒 host、
// 出网字节数、实例运行秒；命令文本 / 输出 / 路径一律不进日志。

const CONTENT = "rm -rf /workspace/secret.txt cat ~/.ssh/id_rsa";

describe("云电脑运营元数据白名单", () => {
  it("白名单就是这六个字段（多一个都算越界）", () => {
    expect([...COMPUTER_OPS_FIELDS].sort()).toEqual(
      ["durationMs", "exitCode", "errorCode", "host", "egressBytes", "runningSeconds"].sort(),
    );
  });

  it("调用元数据：只取耗时 / 退出码 / 错误码，结果里的输出与命令文本一个都不带", () => {
    const result = {
      exitCode: 2,
      output: CONTENT,
      command: CONTENT,
      path: "/workspace/secret.txt",
    };
    const metadata = computerCallOpsOf(result, 1234);
    expect(metadata).toEqual({ durationMs: 1234, exitCode: 2 });
    expect(JSON.stringify(metadata)).not.toContain("secret");
    expect(JSON.stringify(metadata)).not.toContain("rm -rf");
  });

  it("失败调用只有错误码（没有退出码）", () => {
    const failed = { error: "computer_unavailable", output: CONTENT };
    expect(computerCallOpsOf(failed, 8)).toEqual({
      durationMs: 8,
      errorCode: "computer_unavailable",
    });
  });

  it("出网字节 / 被拒 host / 实例运行秒各归其位；被拒只带 host 与原因码", () => {
    expect(computerEgressBytesOpsOf(2048)).toEqual({ egressBytes: 2048 });
    expect(computerEgressDeniedOpsOf("evil.example", "not_allowlisted")).toEqual({
      host: "evil.example",
      errorCode: "not_allowlisted",
    });
    expect(computerSettleOpsOf("12.5")).toEqual({ runningSeconds: 12.5 });
  });

  it("提交了白名单外的键也出不去（上游多塞字段的兜底）", () => {
    const sneaky = {
      durationMs: 1,
      output: CONTENT,
      command: CONTENT,
      path: "/etc/passwd",
      content: CONTENT,
    };
    expect(computerOpsMetadataOf(sneaky)).toEqual({ durationMs: 1 });
  });

  it("undefined / null 字段不进日志", () => {
    expect(computerOpsMetadataOf({ errorCode: null })).toEqual({});
    expect(computerOpsMetadataOf({})).toEqual({});
  });
});
