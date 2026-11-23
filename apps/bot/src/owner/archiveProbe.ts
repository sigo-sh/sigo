// 冷归档的 staging 实测入口（SIGLA-2009 硬性 AC）：在真实 DO 上对约 1 万行线程搬家，量耗时 / CPU、比对搬家前后 `loadOlder`。
// 线程回读索引（SIGLA-2019）的 staging 冒烟也走这里：线上 FTS5、`contentless_delete`、2 MB 行上限（`bigRow` + `recall`）。
// 🔒 不进生产：路由层只在 `SIGLA_ENV = staging` 且录了 `ARCHIVE_PROBE_TOKEN` 时挂出（`routes/archiveProbe.ts`），这里再判一次；
// 只操作名为 `archive-probe-*` 的 DO（不是任何真实用户），摆设数据由它自己造。

import { z } from "zod";

import { randomBotAvatar, type Bot } from "@sigla/bot/server";

import type { OwnerStores } from "./ownerStores";
import type { ArchiveThreadOutcome, ThinkAgentRuntime } from "./thinkRuntime";

/** 探针 DO 名前缀：真实所有者 DO 名是 users 的 user_id（uuid），撞不上。 */
export const ARCHIVE_PROBE_OWNER_PREFIX = "archive-probe-";
const PROBE_MASTER = "0x0000000000000000000000000000000000000000";
const PROBE_BOT_NAME = "Archive probe";
/** 一次 seed 最多追加的行：单次请求留在 DO 的 CPU 上限之内，大线程由调用方分批。 */
const SEED_BATCH_MAX = 2_500;
const PAGE = 50;

export const ArchiveProbeCommandSchema = z.discriminatedUnion("op", [
  /** 追加 `rows` 行（user / assistant 交替，每行正文 `textChars` 字），bot 不存在先建。 */
  z.object({
    op: z.literal("seed"),
    rows: z.number().int().min(1).max(SEED_BATCH_MAX),
    textChars: z.number().int().min(1).max(8_000).default(600),
  }),
  /** 按产品路径搬家：不给切点 = 能搬的最远处。 */
  z.object({ op: z.literal("archive"), throughMessageId: z.string().min(1).optional() }),
  /** 从叶子起用 `loadOlder` 翻到底：条数、页数、内容摘要（SHA-256），搬家前后各跑一次比对。 */
  z.object({ op: z.literal("walk") }),
  z.object({ op: z.literal("stats") }),
  /** 追加一条约 `bytes` 字节的用户消息（> 1.5 MiB 即分块；> 2 MB 测线上行上限），结尾带 `marker`，回读要能命中它。 */
  z.object({
    op: z.literal("bigRow"),
    bytes: z.number().int().min(1).max(4_000_000),
    marker: z.string().min(1).max(200),
  }),
  /** 回读入口：对账（`drain` = 对到底）后按关键词查索引，回命中 id、耗时与索引规模。 */
  z.object({
    op: z.literal("recall"),
    keywords: z.array(z.string().min(1).max(64)).min(1).max(5),
    drain: z.boolean().default(false),
  }),
]);
export type ArchiveProbeCommand = z.infer<typeof ArchiveProbeCommandSchema>;

interface ProbeDeps {
  readonly ownerName: string;
  readonly db: OwnerStores;
  readonly runtime: ThinkAgentRuntime;
  /** 所有者 DO 的 `sql.databaseSize`。 */
  readonly databaseSize: () => number;
  /** 产品形态的 `loadOlder`（含投影），与 RPC 帧回给客户端的同一份。 */
  readonly loadOlder: (
    bot: Bot,
    beforeId: string,
    limit: number,
  ) => Promise<{ readonly messages: readonly unknown[]; readonly hasOlder: boolean } | null>;
}

export async function runArchiveProbe(
  command: ArchiveProbeCommand,
  deps: ProbeDeps,
): Promise<Record<string, unknown>> {
  if (!deps.ownerName.startsWith(ARCHIVE_PROBE_OWNER_PREFIX)) throw new Error("not a probe owner");
  const bot = probeBot(deps);
  const startedAt = Date.now();
  switch (command.op) {
    case "seed": {
      const handle = await deps.runtime.hotSessionHandle(bot);
      const hot = await handle.getHistoryRowStats();
      const from = hot.length + (deps.db.threadArchive.get(bot.botId)?.archivedRows ?? 0);
      for (let i = from; i < from + command.rows; i += 1) {
        await handle.appendMessage({
          id: `probe-${String(i).padStart(6, "0")}`,
          role: i % 2 === 0 ? "user" : "assistant",
          parts: [{ type: "text", text: `message ${String(i)} ${"x".repeat(command.textChars)}` }],
        });
      }
      return { ...counts(deps, bot), wallMs: Date.now() - startedAt };
    }
    case "archive": {
      const before = counts(deps, bot);
      const outcome: ArchiveThreadOutcome = await deps.runtime.archiveThread(
        bot,
        command.throughMessageId,
      );
      return { outcome, before, after: counts(deps, bot), wallMs: Date.now() - startedAt };
    }
    case "walk": {
      const leaf = (await (await deps.runtime.hotSessionHandle(bot)).getHistoryRowStats()).at(-1);
      if (leaf === undefined) return { count: 0 };
      let cursor = leaf.id;
      const pages: [number, boolean][] = [];
      const all: unknown[] = [];
      for (;;) {
        const page = await deps.loadOlder(bot, cursor, PAGE);
        if (page === null) return { error: "cursor_not_found", cursor, pages: pages.length };
        all.unshift(...page.messages);
        pages.push([page.messages.length, page.hasOlder]);
        const first = page.messages[0] as { id?: string } | undefined;
        if (!page.hasOlder || first?.id === undefined) break;
        cursor = first.id;
      }
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(all)),
      );
      return {
        count: all.length,
        pages: pages.length,
        lastPage: pages.at(-1),
        sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
        firstId: (all[0] as { id?: string } | undefined)?.id ?? null,
        wallMs: Date.now() - startedAt,
      };
    }
    case "stats":
      return counts(deps, bot);
    case "bigRow": {
      const handle = await deps.runtime.hotSessionHandle(bot);
      const id = `probe-big-${String(Date.now())}`;
      const filler = "lorem ".repeat(Math.ceil(command.bytes / 6)).slice(0, command.bytes);
      await handle.appendMessage({
        id,
        role: "user",
        parts: [{ type: "text", text: `${filler} ${command.marker}` }],
      });
      return { id, ...counts(deps, bot), wallMs: Date.now() - startedAt };
    }
    case "recall": {
      let rounds = 0;
      if (command.drain) {
        while (rounds < 1_000 && deps.runtime.threadIndex.reconcile(bot).remaining) rounds += 1;
      }
      const drainMs = Date.now() - startedAt;
      const searchedAt = Date.now();
      const { hits, complete } = deps.runtime.threadIndex.search([bot], {
        keywords: command.keywords,
        limit: 10,
      });
      return {
        hits: hits.map((hit) => hit.messageId),
        complete,
        drainRounds: rounds,
        drainMs,
        searchMs: Date.now() - searchedAt,
        ...counts(deps, bot),
      };
    }
  }
}

function probeBot(deps: ProbeDeps): Bot {
  deps.db.owner.ensure({ userId: deps.ownerName, masterAddress: PROBE_MASTER });
  const existing = deps.db.bots.list().find((bot) => bot.name === PROBE_BOT_NAME);
  return (
    existing ??
    deps.db.bots.create({
      name: PROBE_BOT_NAME,
      instructions: "",
      avatar: randomBotAvatar(),
      templateKey: null,
      templateVersion: null,
    })
  );
}

function counts(deps: ProbeDeps, bot: Bot): Record<string, unknown> {
  return {
    botId: bot.botId,
    hotRows: deps.db.thinkTranscript.rowCount(bot.sessionName),
    archiveRows: deps.db.archiveIndex.count(bot.botId),
    archive: deps.db.threadArchive.get(bot.botId),
    indexRows: deps.db.threadIndex.count(bot.botId),
    databaseSize: deps.databaseSize(),
  };
}
