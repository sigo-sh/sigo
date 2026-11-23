// 群用例统一的结果联合（SIG-23）：群 DO 的同步用例与 Worker 侧服务都用它表达拒绝，HTTP 状态映射留在壳。
import type { GroupHttpError } from "../../domain/value-objects/groupProtocol";

/** 成功带值 / 失败带拒绝码；`E` 缺省 = 群入口的线上错误码。 */
export type GroupOutcome<T, E extends string = GroupHttpError> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): { readonly ok: true; readonly value: T } => ({ ok: true, value });

export const fail = <E extends string>(error: E): { readonly ok: false; readonly error: E } => ({
  ok: false,
  error,
});

/** 用例入参的毫秒时刻 → 群 DO RPC 要的 ISO 时刻。 */
export const isoOf = (nowMs: number): string => new Date(nowMs).toISOString();

/** 调用方确知成功时取值（测试摆设、编排里已判过的分支）；失败抛 `Error(error)`。 */
export function unwrap<T, E extends string>(outcome: GroupOutcome<T, E>): T {
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.value;
}
