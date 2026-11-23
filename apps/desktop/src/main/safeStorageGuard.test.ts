import { describe, expect, it } from "vitest";

import { createSafeStorageGuard, type SafeStorageKeychain } from "./safeStorageGuard";
import type { SecurityIncidentSignal } from "./securityIncidents";

const ORIGINAL = "20261101000000Z";
const PLANTED = "20261110080000Z";

/**
 * 替身：Keychain 条目（`cdat` 或缺失）、guard 状态文件、agent-keys.json 是否有槽位、事故队列。
 * `keychain: null` = 平台没有 Keychain 条目（Windows DPAPI）。
 */
function setup({
  entry = ORIGINAL as string | null,
  keychain = true,
  hasAgentKeys = true,
  state = null as string | null,
} = {}) {
  const world = {
    entry,
    state,
    hasAgentKeys,
    archived: 0,
    deletedEntries: 0,
    incidents: [] as { signal: SecurityIncidentSignal; detail: Record<string, unknown> }[],
  };
  const fakeKeychain: SafeStorageKeychain = {
    creationDate: () => world.entry,
    deleteEntry: () => {
      world.deletedEntries++;
      world.entry = null;
    },
  };
  const guard = () =>
    createSafeStorageGuard({
      keychain: keychain ? fakeKeychain : null,
      stateFile: { read: () => world.state, write: (next) => (world.state = next) },
      agentKeys: {
        hasKeys: () => world.hasAgentKeys,
        archive: () => {
          world.archived++;
          world.hasAgentKeys = false;
        },
      },
      incidents: { record: (signal, detail) => world.incidents.push({ signal, detail }) },
    });
  return { world, guard };
}

describe("createSafeStorageGuard · ready 前启动检查", () => {
  it("全新安装（无 agent key、无基线）：放行，不记基线", () => {
    const { world, guard } = setup({ hasAgentKeys: false, entry: null });
    const g = guard();
    g.checkAtStartup();
    expect(g.locked()).toBe(false);
    expect(g.notice()).toBeNull();
    expect(world.incidents).toEqual([]);
  });

  it("无基线但条目已在（开了 cookie 加密，首启即建）：立刻立基线，不等存 key", () => {
    const { world, guard } = setup({ hasAgentKeys: false });
    guard().checkAtStartup();
    world.entry = PLANTED;
    guard().checkAtStartup();
    expect(world.incidents.map((i) => i.signal)).toEqual(["safe_storage_tampered"]);
  });

  it("老版本升级（有 key、无基线、条目在）：以当前条目 cdat 立基线，放行", () => {
    const { world, guard } = setup();
    guard().checkAtStartup();
    expect(world.incidents).toEqual([]);
    // 下一次启动按基线比对：条目被换即命中。
    world.entry = PLANTED;
    guard().checkAtStartup();
    expect(world.incidents.map((i) => i.signal)).toEqual(["safe_storage_tampered"]);
  });

  it("基线一致：放行", () => {
    const { world, guard } = setup();
    guard().checkAtStartup();
    const g = guard();
    g.checkAtStartup();
    expect(g.notice()).toBeNull();
    expect(world.archived).toBe(0);
  });

  it("条目缺失（有 key）：记事故、归档旧 key、提示重新授权；不让 Sigla 静默接着用", () => {
    const { world, guard } = setup({ entry: null });
    const g = guard();
    g.checkAtStartup();
    expect(world.incidents).toEqual([
      { signal: "safe_storage_tampered", detail: { reason: "entry_missing" } },
    ]);
    expect(world.archived).toBe(1);
    expect(g.notice()).toBe("agent_key_reset");
    // 复位已在 ready 前做完：本次会话起用的是 Sigla 自己重建的新 key，金库不锁。
    expect(g.locked()).toBe(false);
  });

  it("cdat 变了（条目被换）：删掉被种的条目、归档旧 key、记事故", () => {
    const { world, guard } = setup({
      state: JSON.stringify({ version: 1, entryCreatedAt: ORIGINAL }),
    });
    world.entry = PLANTED;
    const g = guard();
    g.checkAtStartup();
    expect(world.deletedEntries).toBe(1);
    expect(world.archived).toBe(1);
    expect(world.incidents).toEqual([
      { signal: "safe_storage_tampered", detail: { reason: "entry_replaced" } },
    ]);
    expect(g.notice()).toBe("agent_key_reset");
  });

  it("有基线但已无 key 时条目缺失：仍算事故（条目只会被别人删）", () => {
    const { world, guard } = setup({
      hasAgentKeys: false,
      entry: null,
      state: JSON.stringify({ version: 1, entryCreatedAt: ORIGINAL }),
    });
    guard().checkAtStartup();
    expect(world.incidents.map((i) => i.signal)).toEqual(["safe_storage_tampered"]);
  });

  it("复位后清基线，新 key 存下时以新条目重立基线", () => {
    const { world, guard } = setup({ entry: null });
    const g = guard();
    g.checkAtStartup();
    world.entry = PLANTED; // Sigla 首次加密时由 Electron 重建的条目
    g.keyStored();
    world.incidents = [];
    guard().checkAtStartup();
    expect(world.incidents).toEqual([]);
  });

  it("Windows（无 Keychain 条目）：不比对 cdat，只处理运行期标记的复位", () => {
    const { world, guard } = setup({ keychain: false, entry: null });
    guard().checkAtStartup();
    expect(world.incidents).toEqual([]);
    expect(world.archived).toBe(0);
  });
});

describe("createSafeStorageGuard · 运行期解密失败 / 加密不可用", () => {
  it("锁住本次会话、记事故、提示重启；下次启动 ready 前复位", () => {
    const { world, guard } = setup();
    const g = guard();
    g.checkAtStartup();
    g.reportCipherFailure("decrypt_failed");
    expect(g.locked()).toBe(true);
    expect(g.notice()).toBe("restart_required");
    expect(world.incidents).toEqual([
      { signal: "safe_storage_tampered", detail: { reason: "decrypt_failed" } },
    ]);
    // 同一会话重复失败只记一次。
    g.reportCipherFailure("decrypt_failed");
    expect(world.incidents).toHaveLength(1);

    const next = guard();
    next.checkAtStartup();
    expect(world.deletedEntries).toBe(1);
    expect(world.archived).toBe(1);
    expect(next.locked()).toBe(false);
    expect(next.notice()).toBe("agent_key_reset");
    expect(world.incidents).toHaveLength(1);
  });

  it("提示被确认后不再出现", () => {
    const { guard } = setup({ entry: null });
    const g = guard();
    g.checkAtStartup();
    g.acknowledgeNotice();
    expect(g.notice()).toBeNull();
    expect(guard().notice()).toBeNull();
  });

  it("启动检查本身出错（读不到 Keychain）⇒ 本次锁住、提示重启，不持久化复位（下次重新检查）", () => {
    const { world, guard } = setup();
    const g = guard();
    g.failClosed();
    expect(g.locked()).toBe(true);
    expect(g.notice()).toBe("restart_required");
    expect(world.incidents).toEqual([]);
    const next = guard();
    next.checkAtStartup();
    expect(next.locked()).toBe(false);
    expect(next.notice()).toBeNull();
    expect(world.archived).toBe(0);
  });
});
