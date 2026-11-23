// 硬删（SIGLA-1664）× workerd：非活跃满 180 天到期（生命周期节拍）与「删除全部 Bot 数据」（DELETE /owner/data）走同一路径——
// 删 Think session 与 R2 冷归档 → 撤 alarm → 清空 DO 存储；两条路径各断言 DO 为空。硬删后实例约 1 s 内自重置，下一次请求落到全新实例。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { kernelOf } from "../tests/testing/ownerKernel";
import {
  BOB_IDENTITY,
  call,
  connectModel,
  createBot,
  createRoutine,
  DAY,
  fastForwardLifecycle,
  installKek,
  intentsWhere,
  openAccess,
  ownerStub,
  patchOwner,
  sleep,
} from "../tests/testing/ownerKit";
import type { BotOwner } from "./owner/BotOwner";

/** DO 里还剩的表（平台内部 `_cf_*` 不算）+ alarm。 */
async function readStorage(state: DurableObjectState) {
  return {
    tables: state.storage.sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'",
      )
      .toArray()
      .map((row) => row.name),
    alarm: await state.storage.getAlarm(),
  };
}

function storageLeft() {
  return runInDurableObject(ownerStub(), (_i, state) => readStorage(state));
}

/** 测试读 `BotOwner` 的硬删状态（私有字段，同 longThreadKit 读压缩编排的做法）。 */
interface PurgeProbe {
  readonly purger: { readonly purged: boolean; readonly running: Promise<void> | null };
}

/** 按条件轮询，不按墙钟猜（负载下硬删 / 自重置的耗时不定）；上限交给用例超时。 */
async function until<T>(probe: () => Promise<T | null>): Promise<T> {
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    await sleep(10);
  }
}

/**
 * 等硬删收尾，并在**同一实例**里读清空后的存储：到期硬删在节拍回调之外异步执行，硬删后实例 1 s 自重置、新实例构造期即重建表，
 * 所以既不能固定 sleep 再读，也不能晚到重置之后。硬删在跑就等它（续体是微任务，先于重置定时器），已硬删就当场读。
 */
function storageLeftAfterPurge() {
  return until(() =>
    runInDurableObject(ownerStub(), async (instance, state) => {
      const { purger } = kernelOf(instance) as unknown as PurgeProbe;
      if (!purger.purged) {
        if (purger.running === null) return null;
        await purger.running;
      }
      return readStorage(state);
    }),
  );
}

/** 等硬删过的实例自重置（`ctx.abort`）完：之后的请求落到全新实例，而不是被已硬删的实例拒掉。 */
async function untilResetAfterPurge(): Promise<void> {
  await until(async () => {
    try {
      const purged = await runInDurableObject(
        ownerStub(),
        (instance) => (kernelOf(instance) as unknown as PurgeProbe).purger.purged,
      );
      return purged ? null : true;
    } catch {
      // 正赶上 abort：下一轮落到新实例
      return null;
    }
  });
}

/** 造一份「有数据」的所有者：凭证 + bot（线程）+ 条件 Routine（节拍 alarm）。 */
async function seed(): Promise<string> {
  await call("/me");
  await connectModel();
  const botId = await createBot();
  await createRoutine(botId);
  return botId;
}

/** 等硬删后的自重置过去，再确认新实例是空的所有者。 */
async function expectFreshOwner(): Promise<void> {
  await untilResetAfterPurge();
  expect(await (await call("/me")).json()).toMatchObject({
    status: "ok",
    owner: { status: "active", keyFailures: null },
  });
  expect(await (await call("/bots")).json()).toEqual({ bots: [] });
}

beforeAll(installKek);
beforeEach(openAccess);
afterEach(untilResetAfterPurge);

describe("180 天到期硬删（生命周期节拍）", () => {
  it("到期前 7 天投 purge_notice；到期 alarm 删 Think session → 清空存储（DO 为空）", async () => {
    await seed();
    await call("/owner/stop", { method: "POST" });
    const purgeAt = new Date(Date.now() + 6.5 * DAY).toISOString();
    await patchOwner("purge_at = ?", purgeAt);

    await fastForwardLifecycle();
    const noticeAt = Date.parse(purgeAt) - 7 * DAY;
    const [notice] = await intentsWhere(
      (intent) => intent.intentId === `owner:purge_notice:${String(noticeAt)}`,
    );
    expect(notice).toMatchObject({ thread: null, template: { key: "purge_notice" } });
    expect((await storageLeft()).tables).toContain("bot_owner");

    await patchOwner("purge_at = ?", new Date(Date.now() - 1000).toISOString());
    await fastForwardLifecycle();
    expect(await storageLeftAfterPurge()).toEqual({ tables: [], alarm: null });

    await expectFreshOwner();
  });
});

describe("删除全部 Bot 数据（DELETE /owner/data）", () => {
  it("同一路径立即执行：DO 为空（无表、无 alarm）", async () => {
    await seed();
    await runInDurableObject(ownerStub(), (instance) =>
      (instance as unknown as BotOwner).owner().deleteAllData(BOB_IDENTITY),
    );
    const left = await storageLeft();
    expect(left).toEqual({ tables: [], alarm: null });
    await expectFreshOwner();
  });

  it("skill 库（条目、版本、清单、blob、可见范围、线程副本索引）随硬删全清，无残留（ADR-0307 §3.3，SIGLA-2485）", async () => {
    const botId = await seed();
    const created = await call("/skills", {
      method: "POST",
      body: { name: "morning-note", title: "", description: "Write the brief.", body: "BODY" },
    });
    expect(created.status).toBe(201);
    const { skill } = await created.json<{ skill: { skillId: string } }>();
    const scoped = await call(`/skills/${skill.skillId}/state`, {
      method: "PATCH",
      body: { scope: { mode: "bots", botIds: [botId] } },
    });
    expect(scoped.status).toBe(200);
    const skillTables = [
      "skill_entries",
      "skill_versions",
      "skill_version_files",
      "skill_blobs",
      "skill_bot_scopes",
    ];
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "INSERT INTO skill_thread_refs (skill_id, bot_id, message_id, kind) VALUES (?, ?, 'm1', 'read')",
        skill.skillId,
        botId,
      );
      for (const table of [...skillTables, "skill_thread_refs"]) {
        const [row] = state.storage.sql
          .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)
          .toArray();
        expect(row?.n, table).toBeGreaterThan(0);
      }
    });

    await runInDurableObject(ownerStub(), (instance) =>
      (instance as unknown as BotOwner).owner().deleteAllData(BOB_IDENTITY),
    );
    expect(await storageLeft()).toEqual({ tables: [], alarm: null });
    await expectFreshOwner();
    expect(await (await call("/skills")).json()).toMatchObject({ skills: [] });
  });

  it("R2 冷归档随硬删按所有者前缀全删，别的所有者不受影响（ADR-0328 §3）", async () => {
    const botId = await seed();
    const mine = `owners/${BOB_IDENTITY.userId}/bots/${botId}/archive/`;
    const other = "owners/someone-else/bots/b1/archive/";
    for (const key of [`${mine}1.json.gz`, `${mine}2.json.gz`, `${other}1.json.gz`]) {
      await env.BOT_ARCHIVE.put(key, "x");
    }
    const list = async (prefix: string) =>
      (await env.BOT_ARCHIVE.list({ prefix })).objects.map((object) => object.key);
    expect(await list(mine)).toHaveLength(2);

    await runInDurableObject(ownerStub(), (instance) =>
      (instance as unknown as BotOwner).owner().deleteAllData(BOB_IDENTITY),
    );
    expect(await storageLeft()).toEqual({ tables: [], alarm: null });
    expect(await list(`owners/${BOB_IDENTITY.userId}/`)).toEqual([]);
    expect(await list(other)).toEqual([`${other}1.json.gz`]);
    await expectFreshOwner();
  });

  it("HTTP：204；只要会话有效即可（暂停也能删）；之后是全新的空所有者", async () => {
    await seed();
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true }));
    const response = await call("/owner/data", { method: "DELETE" });
    expect(response.status).toBe(204);
    expect(await storageLeftAfterPurge()).toEqual({ tables: [], alarm: null });
    await openAccess();
    await expectFreshOwner();
  });

  it("方法不符 → 405", async () => {
    expect((await call("/owner/data", { method: "POST" })).status).toBe(405);
  });
});
