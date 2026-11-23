import { describe, expect, it } from "vitest";

import { contractProblems, type AnyDescriptor } from "@sigla/contract-kit";

import * as contract from "../contract";

/** 契约门导出的全部描述符（notifications 只有订阅 HTTP 端点）。 */
function descriptors(): Record<string, AnyDescriptor> {
  const all: Record<string, AnyDescriptor> = {};
  for (const [name, value] of Object.entries(contract as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null || !("kind" in value)) continue;
    if (value.kind === "endpoint" || value.kind === "rpc" || value.kind === "socket")
      all[name] = value as AnyDescriptor;
  }
  return all;
}

describe("notifications 契约（ADR-0319 §1）", () => {
  // 宽进检查在描述符首次使用时才跑（SIG-228），本地单测不显式跑就要等兼容闸或线上首个请求才暴露。
  it("每个描述符都有样例，样例合自己的 schema，出参宽进", () => {
    const all = descriptors();
    expect(Object.keys(all).length).toBeGreaterThanOrEqual(6);
    expect(contractProblems(all)).toEqual([]);
  });

  it("全部路径在 /api/notifications/v1 下（ADR-0319 §3），端点身份不重复", () => {
    const ids = new Set<string>();
    for (const descriptor of Object.values(descriptors())) {
      if (descriptor.kind !== "endpoint") continue;
      expect(descriptor.path.startsWith(`${contract.NOTIFICATIONS_API_BASE}/`)).toBe(true);
      const id = `${descriptor.method} ${descriptor.path}`;
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  });
});
