// 运营封禁云电脑（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4，规格 `docs/bot/computer.md` §4.1 §6 §9.5）：
// - admin 端点按所有者封禁 / 解封（Worker secret + Bearer，没录 token = 404）；
// - 封禁写 `BotComputer` 存储、立即销毁实例（文件保留），之后 `computer__*` 回 `computer_unavailable`、聊天不受影响；
// - 两个方向都落所有者级审计 `computer_banned`（`bot_id` 为空，记方向与理由码）；
// - `GET /computer` 带出 `bannedAt`（Bot 设置就地渲染，见票面偏差）。
// 机器是 `@sigla/bot/testing` 的内存替身（`tests/testing/computerHarness.ts`）。
import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import {
  BAN_OWNER,
  call,
  chat,
  computerState,
  createBot,
  exec,
  execParts,
  ORIGIN,
  ownerStub,
  registerComputerHooks,
} from "../tests/testing/computerHarness";
import { createOwnerStores } from "./owner/ownerStores";

registerComputerHooks(BAN_OWNER);

const ADMIN_TOKEN = "test-computer-admin-token";

function admin(
  ownerId: string,
  body: unknown,
  authorization: string | null = `Bearer ${ADMIN_TOKEN}`,
) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/internal/computer-admin/${ownerId}`, {
      method: "POST",
      headers: {
        ...(authorization === null ? {} : { Authorization: authorization }),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}

function ownerAuditEvents() {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    createOwnerStores(state.storage).audit.listOwnerEvents(20),
  );
}

describe("运营封禁云电脑（ADR-0256 §7）", () => {
  it("没录 token / token 不对 / 所有者不存在 → 404（不暴露入口）", async () => {
    expect((await admin(BAN_OWNER.userId, { action: "ban", reason: "mining" }, null)).status).toBe(
      404,
    );
    expect(
      (await admin(BAN_OWNER.userId, { action: "ban", reason: "mining" }, "Bearer wrong")).status,
    ).toBe(404);
    // 先建过所有者（"beforeeach" 的凭证调用已经建了），换一个 UUID 就是不存在。
    expect(
      (await admin("99999999-0000-4000-8000-000000000000", { action: "ban", reason: "mining" }))
        .status,
    ).toBe(404);
  });

  it("封禁：销毁实例、文件保留；computer__* 回 computer_unavailable，聊天照常；审计记方向 + 理由码", async () => {
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    expect(await computerState()).toMatchObject({ running: true });

    const banned = await admin(BAN_OWNER.userId, { action: "ban", reason: "mining" });
    expect(banned.status).toBe(200);
    expect(await banned.json()).toMatchObject({ banned: true, reason: "mining" });
    // 立即销毁实例；工作区落进备份 / snapshot（解封后文件还在）。
    const state = await computerState();
    expect(state.running).toBe(false);
    expect(state.backups.length).toBeGreaterThan(0);
    expect(state.snapshots.length).toBeGreaterThan(0);

    // `computer__*` 一律回 `computer_unavailable`；聊天本身不受影响（照常有回答）。
    const blocked = await chat(await createBot(), exec({ command: "echo hi" }));
    expect(execParts(blocked.thread)[0]).toMatchObject({
      output: { error: "computer_unavailable" },
    });
    expect(blocked.reply.length).toBeGreaterThan(0);
    expect((await computerState()).execs.at(-1)?.command).toBe("touch /workspace/shared/notes.txt");

    // 设置视图带出封禁时刻。
    const view = (await (await call("/computer")).json()) as { bannedAt: string | null };
    expect(typeof view.bannedAt).toBe("string");

    const events = await ownerAuditEvents();
    expect(events[0]).toMatchObject({
      botId: null,
      stage: "computer_banned",
      detail: { direction: "ban", reason: "mining" },
    });
  });

  it("解封：下一次 computer__* 恢复可用且文件还在；审计记 unban", async () => {
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    expect((await admin(BAN_OWNER.userId, { action: "ban", reason: "network_abuse" })).status).toBe(
      200,
    );

    const unbanned = await admin(BAN_OWNER.userId, { action: "unban" });
    expect(unbanned.status).toBe(200);
    expect(await unbanned.json()).toEqual({ banned: false, reason: null, at: null });

    const after = await chat(
      await createBot(),
      exec({ command: "test -e /workspace/shared/notes.txt" }),
    );
    expect(execParts(after.thread)[0]).toMatchObject({ output: { exitCode: 0 } });
    expect((await (await call("/computer")).json()) as { bannedAt: string | null }).toMatchObject({
      bannedAt: null,
    });

    const events = await ownerAuditEvents();
    expect(events[0]).toMatchObject({
      botId: null,
      stage: "computer_banned",
      detail: { direction: "unban", reason: "other" },
    });
    expect(events[1]).toMatchObject({ stage: "computer_banned", detail: { direction: "ban" } });
  });

  it("封禁期间不唤醒机器、上传也不收", async () => {
    expect(
      (await admin(BAN_OWNER.userId, { action: "ban", reason: "resource_abuse" })).status,
    ).toBe(200);
    const botId = await createBot();
    const blocked = await chat(botId, exec({ command: "echo hi" }));
    expect(execParts(blocked.thread)[0]).toMatchObject({
      output: { error: "computer_unavailable" },
    });
    expect((await computerState()).boots).toBe(0);

    const upload = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/bots/${botId}/uploads?name=notes.txt`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${BAN_OWNER.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(upload.status).toBe(503);
    expect(await upload.json()).toEqual({ error: "COMPUTER_UNAVAILABLE" });
  });
});

describe("运营元数据（ADR-0258 §4）", () => {
  it("每次调用一条 computer_call（耗时 / 退出码），日志里没有命令文本", async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
    try {
      const botId = await createBot();
      await chat(botId, exec({ command: "echo super-secret-output" }));
    } finally {
      log.mockRestore();
    }
    const calls = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry["event"] === "computer_call");
    expect(calls.length).toBeGreaterThan(0);
    const allowed = new Set(["event", "user_id", "durationMs", "exitCode", "errorCode"]);
    for (const call of calls) {
      for (const key of Object.keys(call)) expect(allowed.has(key)).toBe(true);
      expect(typeof call["durationMs"]).toBe("number");
      expect(JSON.stringify(call)).not.toContain("super-secret-output");
      expect(JSON.stringify(call)).not.toContain("echo");
    }
  });
});
