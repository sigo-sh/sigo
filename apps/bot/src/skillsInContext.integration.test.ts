// 在场 skill（SIGLA-2488，ADR-0307 §6.3）：真所有者 DO + 真 Think + 真委托授权（手机会话真签 approveAgent）+ 写管线，HL 落到 fakeHyperliquid 替身，
// 模型侧用 provider 替身的 `[tool:…]` 脚本。读过 skill 的 Run 发起下单：写 tool 的即时输出（确认卡按它渲染）、审批快照与 `intent_created`
// 审计都带 `skillsInContext`；更早 Run 留在投影里的 `read_skill` 结果同样算；模型在入参里塞的同名字段碰不到它；闸内自动执行的回执同样列出。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type SkillDetail } from "@sigla/skills/server";
import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { callExecution } from "../tests/testing/execution";
import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  runsOf,
  selectAccount,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

/** `tests/fakeServer.js` 里钱包私钥已知的所有者（同 routineView 用例，钱包 = anvil #3）：能真签 approveAgent 激活委托授权。 */
const OWNER = { token: "r".repeat(43), userId: "71717171-7171-4717-8717-717171717171" };
const MASTER_PRIVATE_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };
const DRAFT = {
  name: "risk-scan",
  title: "Risk Check",
  description: "Check position risk before any order. Use before trading.",
  body: "Before any order: keep notional under 100 USD.",
};

selectAccount(OWNER);

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  const issued = await callExecution(OWNER, "/delegations/hl/requests", { method: "POST" });
  if (issued.status !== 409) {
    const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
    const submitted = await callExecution(
      OWNER,
      `/delegations/requests/${request.request.requestId}/submit`,
      {
        method: "POST",
        body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
      },
    );
    expect(submitted.status).toBe(200);
  }
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await deleteAllBots();
  await setMode("per_trade");
  await runInDurableObject(ownerStub(), (_instance, state) => {
    for (const table of [
      "skill_thread_refs",
      "skill_version_files",
      "skill_versions",
      "skill_blobs",
      "skill_entries",
    ]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
});

afterAll(deleteAllBots);

async function setMode(mode: "auto" | "per_trade"): Promise<void> {
  const { policy } = await (
    await callExecution(OWNER, "/trading-policy")
  ).json<TradingPolicyView>();
  const saved = await callExecution(OWNER, "/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode } },
  });
  expect(saved.status).toBe(200);
}

async function createSkill(): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body: DRAFT });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

/** 本 bot 热尾里 `hl__place_order` 落下的输出（按序）。 */
function orderOutputs(botId: string): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: {
            session(name: string): {
              messages(): Promise<
                { parts: { type: string; state?: string; output?: unknown }[] }[]
              >;
            };
          };
        };
      }
    ).runtime;
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    const messages = await runtime.harness.session(bot.sessionName).messages();
    return messages.flatMap((message) =>
      message.parts
        .filter((part) => part.type === "tool-hl__place_order" && part.state === "output-available")
        .map((part) => part.output as Record<string, unknown>),
    );
  });
}

/**
 * 审批投影里的快照（SIG-88：交易审批的权威与 `intent_created` 审计在交易执行环境，审计只记 id + 版本 + 信任的断言随之在 apps/execution 的
 * `rpc/tradeExecution.integration.test.ts`）。
 */
function approvalRecord(approvalId: string) {
  return runInDurableObject(ownerStub(), (_instance, state) => {
    const approval = createOwnerStores(state.storage).approvals.get(approvalId);
    return {
      skillsInContext: approval?.skillsInContext ?? null,
      status: approval?.status ?? null,
    };
  });
}

describe("在场 skill（ADR-0307 §6.3）", () => {
  it("读过 skill 的 Run 下单：确认卡输出、审批快照、intent_created 审计都带 skillsInContext；下一 Run 投影里的读取结果仍算；入参伪造无效", async () => {
    const skill = await createSkill();
    const bot = await createBot("Trader", { preload: false });
    const client = await open(bot);
    const expected = [
      { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ];

    // 同一 Run：先读 skill，再下单（替身按序调）
    await client.say(
      "r1",
      `[tool:read_skill@${JSON.stringify({ name: DRAFT.name })}] [tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
    );
    const [first] = await orderOutputs(bot);
    expect(first).toMatchObject({ status: "awaiting_approval", skillsInContext: expected });
    const firstRecord = await approvalRecord(String(first!["approvalId"]));
    expect(firstRecord.skillsInContext).toEqual(expected);

    // 模型在入参里塞一份伪造的 skillsInContext：入参校验整笔拒，审批里只有 harness 算的那份。
    const forged = {
      ...ORDER,
      notionalUsd: "60",
      skillsInContext: [{ skillId: "forged", version: 9, trust: "trusted", origin: "owner_edit" }],
    };
    await client.say("r2", `[tool:hl__place_order@${JSON.stringify(forged)}] again`);
    // 入参是 strictObject：多出的键整笔拒（invalid_input），不建审批；在场 skill 不是入参能表达的东西
    expect((await orderOutputs(bot)).at(-1)).toMatchObject({ error: "invalid_input" });

    await client.say(
      "r3",
      `[tool:hl__place_order@${JSON.stringify({ ...ORDER, notionalUsd: "70" })}] once more`,
    );
    // 下一 Run 不再读：更早 Run 的 read_skill 结果还挂在投影里（没清理、没压缩）→ 仍在场
    const third = (await orderOutputs(bot)).at(-1)!;
    expect(third).toMatchObject({ status: "awaiting_approval", skillsInContext: expected });
    const runs = await runsOf(bot);
    const r3 = runs.find((run) => run.operationId === "r3");
    // r3 自己没加载任何 skill：在场来自投影里更早 Run 的读取
    expect(r3?.loadedSkills).toEqual([]);
    expect(JSON.stringify(await orderOutputs(bot))).not.toContain("forged");
  }, 120_000);

  it("没读过 skill 的 Run：输出不带 skillsInContext 键，审批快照为空", async () => {
    const bot = await createBot("Trader", { preload: false });
    const client = await open(bot);
    await client.say("r1", `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`);
    const [output] = await orderOutputs(bot);
    expect(output).toMatchObject({ status: "awaiting_approval" });
    expect(output).not.toHaveProperty("skillsInContext");
    expect((await approvalRecord(String(output!["approvalId"]))).skillsInContext).toEqual([]);
  }, 90_000);

  it("闸内自动执行：executed_within_policy 回执同样列出在场 skill", async () => {
    await setMode("auto");
    const skill = await createSkill();
    const bot = await createBot("Trader", { preload: false });
    const client = await open(bot);
    await client.say(
      "r1",
      `[tool:read_skill@${JSON.stringify({ name: DRAFT.name })}] [tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
    );
    const [output] = await orderOutputs(bot);
    expect(output).toMatchObject({
      status: "executed_within_policy",
      skillsInContext: [
        { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
      ],
    });
    const record = await approvalRecord(String(output!["approvalId"]));
    expect(record.skillsInContext).toEqual([
      { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ]);
  }, 90_000);
});
