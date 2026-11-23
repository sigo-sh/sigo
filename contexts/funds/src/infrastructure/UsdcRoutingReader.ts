/**
 * UsdcRoutingReader —— 未文档化 `/info` `{"type":"usdcRouting"}` 的 reader。
 *
 * HL 官方 gitbook 无此 type，SDK `InfoClient` 无对应具名方法，故走 shared-kernel 的
 * `createRawInfoRequester`（同一条 `SharedInfoTransport`，仍受并发去重与 429 背压约束）。
 * 响应形状未验证——非字符串字段一律当缺失处理，交给 domain `resolveUsdcRouting` 按 Legacy 兜底。
 */
import type { UsdcRoutingWire } from "../domain/usdcRouting";

/** 只依赖裸 `/info` requester 的这一个方法，测试注入 fake。 */
export interface UsdcRoutingClient {
  request<T>(payload: unknown, signal?: AbortSignal): Promise<T>;
}

function toWireField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export async function readUsdcRouting(
  client: UsdcRoutingClient,
  signal?: AbortSignal,
): Promise<UsdcRoutingWire> {
  const raw = await client.request<Record<string, unknown>>({ type: "usdcRouting" }, signal);
  return {
    depositRoute: toWireField(raw?.["depositRoute"]),
    withdrawalRoute: toWireField(raw?.["withdrawalRoute"]),
  };
}
