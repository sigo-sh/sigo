import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import type { SkillAuditStage, SkillHostPort } from "../../../domain/skills/skillHostPorts";
import { openSkillsDatabase } from "../skillsDatabase";

// 主缝：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成 node:sqlite 替身；宿主（核心 bot）的事实用内存替身：Bot 名单、审计表、
// Run 加载记录（`SkillHostPort`）。审计落在测试自带的 `host_audit_events` 表（与宿主真实的审计表同形的 stage / detail_json / at），断言直接读它。

export interface FakeBot {
  readonly botId: string;
  readonly name: string;
  /** 它现在的线程 id（核心的 `bot.sessionName`）。 */
  readonly sessionName: string;
}

export interface FakeSkillHost extends SkillHostPort {
  /** 登记一个 bot（`threadId` = 它现在的线程 id）。 */
  readonly addBot: (bot?: { readonly name?: string; readonly threadId?: string }) => FakeBot;
  /** 删 bot（线程随之删）。 */
  readonly deleteBot: (botId: string) => void;
  /** 某 bot 的当前线程换了（写版本时的线程已不在）。 */
  readonly setThread: (botId: string, threadId: string) => void;
  /** 设该 bot 的 Run 加载过的 skill。 */
  readonly setLoaded: (
    botId: string,
    loaded: readonly { readonly skillId: string; readonly lastAt: string }[],
  ) => void;
}

export function createFakeSkillHost(
  storage: ReturnType<typeof createNodeSqliteOwnerStorage>,
): FakeSkillHost {
  storage.sql.exec(
    `CREATE TABLE host_audit_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, stage TEXT NOT NULL, detail_json TEXT NOT NULL, at TEXT NOT NULL)`,
  );
  const bots = new Map<string, { name: string; threadId: string }>();
  const loadedByBot = new Map<string, { skillId: string; lastAt: string }[]>();
  let seq = 0;
  return {
    botsExist: (ids) => ids.every((id) => bots.has(id)),
    recordAudit: (stage: SkillAuditStage, detail, at) => {
      storage.sql.exec(
        `INSERT INTO host_audit_events (stage, detail_json, at) VALUES (?, ?, ?)`,
        stage,
        JSON.stringify(detail),
        at,
      );
    },
    recentlyLoadedSkills: (botId) => loadedByBot.get(botId) ?? [],
    conversationAlive: (botId, threadId) => {
      const bot = bots.get(botId);
      return bot !== undefined && (threadId === null || bot.threadId === threadId);
    },
    addBot: (bot = {}) => {
      seq += 1;
      const botId = `bot-${String(seq)}`;
      bots.set(botId, { name: bot.name ?? "Scout", threadId: bot.threadId ?? `thread-${botId}` });
      const added = bots.get(botId)!;
      return { botId, name: added.name, sessionName: added.threadId };
    },
    deleteBot: (botId) => {
      bots.delete(botId);
    },
    setThread: (botId, threadId) => {
      const bot = bots.get(botId);
      if (bot !== undefined) bots.set(botId, { ...bot, threadId });
    },
    setLoaded: (botId, loaded) => {
      loadedByBot.set(botId, [...loaded]);
    },
  };
}

export function setup(start = "2026-10-24T08:00:00.000Z") {
  const storage = createNodeSqliteOwnerStorage();
  const host = createFakeSkillHost(storage);
  let clock = new Date(start);
  let seq = 0;
  const repos = openSkillsDatabase(storage, {
    host,
    now: () => clock,
    newId: () => `id-${String((seq += 1)).padStart(3, "0")}`,
  });
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { storage, repos, host, advance, now: () => clock };
}

/** 登记一个 bot（测试里的 `seedBot`）。 */
export function seedBot(host: FakeSkillHost): FakeBot {
  return host.addBot();
}
