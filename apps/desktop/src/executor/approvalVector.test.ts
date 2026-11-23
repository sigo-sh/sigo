// 接缝 F（SIGLA-2242 Testing Decisions，SIGLA-2252）：执行器这一侧跑跨端固定向量——手机签名器在 apps/mobile 跑同一组。
// 执行器验批准签名 / 验扫码 mac 都经 `@sigla/execution-target/server` 的同一份实现（手机批准切片 SIGLA-2253 接进执行流程）。
import { describe, expect, it } from "vitest";

import {
  desktopApproverIdOf,
  verifyDesktopApprovalSignature,
  verifyDesktopApproverPairingMac,
} from "@sigla/execution-target/server";
import { DESKTOP_APPROVAL_VECTOR as V } from "@sigla/execution-target/testing";

describe("执行器验签：跨端向量（接缝 F）", () => {
  it("向量签名验过，换任一字段即不过", async () => {
    const base = { approverPubKey: V.approverPubKey, ...V.approval, signature: V.signature };
    expect(await verifyDesktopApprovalSignature(base)).toBe(true);
    expect(await verifyDesktopApprovalSignature({ ...base, decision: "deny" })).toBe(false);
    expect(await verifyDesktopApprovalSignature({ ...base, ts: base.ts + 1 })).toBe(false);
  });

  it("向量 mac 验过、approverId 一致", async () => {
    expect(
      await verifyDesktopApproverPairingMac({
        k: V.k,
        nodeId: V.nodeId,
        approverPubKey: V.approverPubKey,
        mac: V.mac,
      }),
    ).toBe(true);
    expect(await desktopApproverIdOf(V.approverPubKey)).toBe(V.approverId);
  });
});
