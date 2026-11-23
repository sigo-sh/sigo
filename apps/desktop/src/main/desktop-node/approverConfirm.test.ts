// 执行器核心测试的 main 半边（SIGLA-2252 AC2）：`mac` 正确但 main 没收到硬件点击，不写入。
import { describe, expect, it } from "vitest";

import type { AddApproverVerdict, LocalApprover } from "../../shared/executorChannel";
import { confirmAndAddApprover } from "./approverConfirm";
import { createNodeStore } from "./nodeStore";

const APPROVER: LocalApprover = {
  approverId: "idu7qr0F-GFqOI4YRMizqg",
  deviceName: "iPhone 16",
  publicKey: "BAkNBVXNriscpVnhDhrlbxlXD2ol",
};

function enrolledStore(enabled = true) {
  let contents: string | null = null;
  const store = createNodeStore({
    read: () => contents,
    write: (next) => {
      contents = next;
    },
  });
  store.enrolled({ nodeId: "n1", nodeRef: "ref", name: "Mac", botOrigin: "https://bot" });
  if (!enabled) store.setEnabled(false);
  return store;
}

async function run(verdict: AddApproverVerdict, store = enrolledStore()) {
  const asked: string[] = [];
  const added: number[] = [];
  const result = await confirmAndAddApprover({
    requestId: "r1",
    approver: APPROVER,
    expiresAt: 1,
    store,
    hardenedConfirm: {
      confirmAddApprover: ({ deviceName }) => {
        asked.push(deviceName);
        return Promise.resolve(verdict);
      },
    },
    onAdded: (state) => added.push(state.authorization.approvers.length),
  });
  return { result, asked, added, approvers: store.get().authorization.approvers };
}

describe("confirmAndAddApprover", () => {
  it("硬件点击「添加」→ 写入公钥并通知调用方推授权", async () => {
    const outcome = await run("added");
    expect(outcome.result).toBe("added");
    expect(outcome.asked).toEqual(["iPhone 16"]);
    expect(outcome.approvers).toEqual([APPROVER]);
    expect(outcome.added).toEqual([1]);
  });

  it.each(["denied", "expired", "cancelled", "stopped", "unavailable"] as const)(
    "没有硬件点击（%s）→ 不写入",
    async (verdict) => {
      const outcome = await run(verdict);
      expect(outcome.result).toBe(verdict);
      expect(outcome.approvers).toEqual([]);
      expect(outcome.added).toEqual([]);
    },
  );

  it("开关关着：不弹窗、不写入", async () => {
    const outcome = await run("added", enrolledStore(false));
    expect(outcome.result).toBe("unavailable");
    expect(outcome.asked).toEqual([]);
    expect(outcome.approvers).toEqual([]);
  });

  it("同一部手机重钉 = 替换，不重复", async () => {
    const store = enrolledStore();
    await run("added", store);
    store.addApprover({ ...APPROVER, deviceName: "Renamed" });
    expect(store.get().authorization.approvers).toEqual([{ ...APPROVER, deviceName: "Renamed" }]);
  });
});
