// 云电脑运营元数据（SIGLA-2207，ADR-0258 §4 §6）：运营排障只看元数据，读不到内容。字段白名单是**封闭清单**——调用次数
// （一条调用日志 = 一次）、耗时、退出码、错误码、出网被拒 host、出网字节数、实例运行秒；命令文本、输出、文件内容、路径一律
// 不进日志。白名单在 domain 里收口，壳只经这些构造函数产出日志字段，测试断言键 ⊆ 白名单且不带内容。
//
// 零运行时依赖：本文件经 `.` 门进两壳、经 `/server` 门进 apps/bot。

import { isRecord } from "@sigla/shared-kernel/server";

export const COMPUTER_OPS_FIELDS = [
  "durationMs",
  "exitCode",
  "errorCode",
  "host",
  "egressBytes",
  "runningSeconds",
] as const;
export type ComputerOpsField = (typeof COMPUTER_OPS_FIELDS)[number];
export type ComputerOpsMetadata = Partial<Record<ComputerOpsField, string | number>>;

/**
 * 白名单过滤：只留封闭清单里的键、丢掉 `undefined`。壳用它兜底——即便上游多塞了字段也出不去。
 */
export function computerOpsMetadataOf(input: {
  readonly durationMs?: number;
  readonly exitCode?: number;
  readonly errorCode?: string | null;
  readonly host?: string;
  readonly egressBytes?: number;
  readonly runningSeconds?: number;
}): ComputerOpsMetadata {
  const metadata: Record<string, string | number> = {};
  const values: readonly (readonly [ComputerOpsField, string | number | undefined | null])[] = [
    ["durationMs", input.durationMs],
    ["exitCode", input.exitCode],
    ["errorCode", input.errorCode],
    ["host", input.host],
    ["egressBytes", input.egressBytes],
    ["runningSeconds", input.runningSeconds],
  ];
  for (const [field, value] of values) {
    if (value === undefined || value === null) continue;
    metadata[field] = value;
  }
  return metadata;
}

/** 一次 `computer__*` 调用（逐条日志即调用次数）：耗时 + 退出码 / 错误码，`output` 与 `command` 恒不取。 */
export function computerCallOpsOf(result: unknown, durationMs: number): ComputerOpsMetadata {
  const record = isRecord(result) ? result : {};
  const exitCode = typeof record["exitCode"] === "number" ? record["exitCode"] : undefined;
  const error = typeof record["error"] === "string" ? record["error"] : undefined;
  return computerOpsMetadataOf({
    durationMs,
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(error === undefined ? {} : { errorCode: error }),
  });
}

/** 一次放行的出网请求：只记字节数，不记 host / path / query（host 只出现在被拒那条）。 */
export function computerEgressBytesOpsOf(bytes: number): ComputerOpsMetadata {
  return computerOpsMetadataOf({ egressBytes: bytes });
}

/** 一次被拒的出网请求：只记 host，不记 path / query（ADR-0258 §4）；`errorCode` = 拒绝原因码。 */
export function computerEgressDeniedOpsOf(host: string, reason: string): ComputerOpsMetadata {
  return computerOpsMetadataOf({ host, errorCode: reason });
}

/** 一段计费结算对应的实例运行秒（`runSeconds` 是十进制秒串，这里只是元数据，不参与金额算术）。 */
export function computerSettleOpsOf(runSeconds: string): ComputerOpsMetadata {
  const seconds = Number(runSeconds);
  return Number.isFinite(seconds) ? computerOpsMetadataOf({ runningSeconds: seconds }) : {};
}
