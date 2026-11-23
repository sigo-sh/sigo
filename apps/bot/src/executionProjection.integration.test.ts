// 交易审批投影（ADR-0320 §5 D2，SIG-88）：结算权威在交易执行环境（apps/execution 真身，辅助 worker），bot 只存投影
//（`authority = execution`）。`approval.changed` 至少一次投递：按（id, version）去重、状态只前进；Queue 事件丢了，线程打开 / 重连 / DO 唤醒
// 时向执行环境 `approvals(ids)` 对账把投影推到终态。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Approval } from "@sigla/bot/server";

import {
  activateTrading,
  answerTrade,
  eventually,
  patchTradingPolicy,
} from "../tests/testing/execution";
import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  selectAccount,
} from "../tests/testing/longThreadKit";
import type { TestAccount } from "../tests/testing/ownerAccount";
import { createOwnerStores } from "./owner/ownerStores";

/** tests/fakeServer.js 里本文件专用的手机会话（钱包 = anvil #8）。 */
const PHONE: TestAccount = {
  token: "Xe".repeat(21) + "X",
  userId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e8e",
};
const MASTER_PRIVATE_KEY = "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97";
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

selectAccount(PHONE);

const clients: ChatClient[] = [];

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  await activateTrading(PHONE, MASTER_PRIVATE_KEY);
  await patchTradingPolicy(PHONE, { mode: "per_trade" });
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await deleteAllBots();
});

function projectionOf(approvalId: string): Promise<Approval | null> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).approvals.get(approvalId),
  );
}

/** 模型调 `hl__place_order` → 执行环境建卡 → bot 落投影；回卡 id。 */
async function pendingTrade(): Promise<{ botId: string; approvalId: string }> {
  const botId = await createBot("Trader", { preload: false });
  const client = await ChatClient.open(botId);
  clients.push(client);
  await client.say("r1", `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`);
  const [approval] = await runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string; authority: string; status: string }>(
        "SELECT approval_id AS id, authority, status FROM bot_approvals WHERE bot_id = ?",
        botId,
      )
      .toArray(),
  );
  expect(approval).toMatchObject({ authority: "execution", status: "pending" });
  return { botId, approvalId: approval!.id };
}

describe("交易审批投影（ADR-0320 §5）", () => {
  it("手机在执行环境批准 → approval.changed 推进投影、挂回执；重复投递 / 旧版本到达不动投影（只前进一次）", async () => {
    const { approvalId } = await pendingTrade();
    expect((await answerTrade(PHONE, approvalId, true)).status).toBe(200);
    const settled = await eventually(
      () => projectionOf(approvalId),
      (value) => value?.status === "executed",
    );
    expect(settled).toMatchObject({ decidedBy: "mobile", result: { ok: true } });
    expect(settled!.receiptAfterMessageId).not.toBeNull();
    const version = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ version: number; updated_at: string }>(
          "SELECT version, updated_at FROM bot_approvals WHERE approval_id = ?",
          approvalId,
        )
        .one(),
    );
    expect(version.version).toBeGreaterThan(0);

    // 同一事件再投一次、旧版本（pending）乱序到达：投影不动
    const event = (status: string, at: number) => ({
      type: "approval.changed" as const,
      event: {
        ownerId: PHONE.userId,
        ref: { authority: "execution" as const, id: approvalId },
        status: status as "executed",
        version: at,
        decidedBy: "mobile" as const,
        result: { ok: true },
      },
    });
    await ownerStub().tradeExecution().applyExecutionEvent(event("executed", version.version));
    await ownerStub().tradeExecution().applyExecutionEvent(event("pending", 0));
    const after = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ version: number; updated_at: string; status: string }>(
          "SELECT version, updated_at, status FROM bot_approvals WHERE approval_id = ?",
          approvalId,
        )
        .one(),
    );
    expect(after).toEqual({ ...version, status: "executed" });
  });

  it("Queue 事件丢失：投影停在 pending；线程重连时向执行环境 approvals(ids) 对账，推到终态", async () => {
    const { botId, approvalId } = await pendingTrade();
    expect((await answerTrade(PHONE, approvalId, false)).status).toBe(200);
    // 事件可能先到：等它落定后把投影改回「没收到事件」的样子（version 0 / pending / 未结算）
    await eventually(
      () => projectionOf(approvalId),
      (value) => value?.status === "denied",
    );
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE bot_approvals SET status = 'pending', version = 0, decided_by = NULL, resolved_at = NULL, receipt_after_message_id = NULL WHERE approval_id = ?",
        approvalId,
      );
    });
    expect(await projectionOf(approvalId)).toMatchObject({ status: "pending" });

    // 线程重连（打开）：bot 对未终结的投影拉一次执行环境的现状
    clients.push(await ChatClient.open(botId));
    const reconciled = await eventually(
      () => projectionOf(approvalId),
      (value) => value?.status === "denied",
    );
    expect(reconciled).toMatchObject({ decidedBy: "mobile" });
  });

  it("bot 的答卡入口不结算交易审批：409 EXECUTION_AUTHORITY，卡不动", async () => {
    const { botId, approvalId } = await pendingTrade();
    const answered = await call(`/bots/${botId}/approvals/${approvalId}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(answered.status).toBe(409);
    expect(await answered.json()).toEqual({ error: "EXECUTION_AUTHORITY" });
    expect(await projectionOf(approvalId)).toMatchObject({ status: "pending" });
  });
});
