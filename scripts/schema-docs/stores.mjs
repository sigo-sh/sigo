// 存储登记表：每个可生成数据字典的存储一条。新增存储 = 在这里加一条 + `pnpm schema-docs scaffold <id>` 建 docs/data/<id>/。
// 全存储总览（含 R2 / KV / 尚无字典的存储）见 docs/data/README.md；约定见 docs/data/CONVENTIONS.md。
// kind：
//   - "sql-dir"：一个目录下按文件名排序的 *.sql 迁移（D1，wrangler d1 migrations）。不递归子目录。
//   - "do-ts-array"：DO SQLite 的 TS 迁移数组 `{ version, up(sql) }[]`；`migrations` 指 TS 文件，`export` 是数组名。
//     按 version 顺序重放 up() 实际发出的语句（extract.mjs）。

export const STORES = {
  "social-direct-conversation-do": {
    title: "SocialDirectConversation DO",
    kind: "do-ts-array",
    engine: "Cloudflare Durable Object SQLite（每私信会话一实例）",
    binding: "SOCIAL_DIRECT_CONVERSATION → SocialDirectConversation（apps/server/wrangler.jsonc）",
    migrations: "contexts/social/src/infrastructure/sqlite/migrations.ts",
    export: "CHANNEL_SCHEMA_MIGRATIONS",
    context: "contexts/social",
  },
  "social-inbox-do": {
    title: "SocialInbox DO",
    kind: "do-ts-array",
    engine: "Cloudflare Durable Object SQLite（每用户一实例）",
    binding: "SOCIAL_INBOX → SocialInbox（apps/server/wrangler.jsonc）",
    migrations: "contexts/social/src/infrastructure/sqlite/inbox/inboxMigrations.ts",
    export: "INBOX_SCHEMA_MIGRATIONS",
    context: "contexts/social",
  },
  "social-group-do": {
    title: "SocialGroup DO",
    kind: "do-ts-array",
    engine: "Cloudflare Durable Object SQLite（每群一实例）",
    binding: "SOCIAL_GROUP → SocialGroup（apps/server/wrangler.jsonc）",
    migrations: "contexts/social/src/infrastructure/sqlite/group/groupMigrations.ts",
    export: "GROUP_SCHEMA_MIGRATIONS",
    context: "contexts/social",
  },
  "social-db": {
    title: "SOCIAL_DB",
    kind: "sql-dir",
    engine: "Cloudflare D1（SQLite）",
    binding: "SOCIAL_DB（apps/server/wrangler.local.jsonc；远端待手动创建）",
    migrations: "apps/server/migrations/social",
    context: "contexts/social",
  },
  "billing-db": {
    title: "BILLING_DB",
    kind: "sql-dir",
    engine: "Cloudflare D1（SQLite）",
    binding: "BILLING_DB（apps/server/wrangler.local.jsonc；远端待手动创建）",
    migrations: "apps/server/migrations/billing",
    context: "contexts/billing",
  },
  "user-db": {
    title: "USER_DB",
    kind: "sql-dir",
    engine: "Cloudflare D1（SQLite）",
    binding: "USER_DB（apps/server/wrangler.jsonc）",
    migrations: "apps/server/migrations/users",
    context: "contexts/users",
  },
  "notification-db": {
    title: "NOTIFICATION_DB",
    kind: "sql-dir",
    engine: "Cloudflare D1（SQLite）",
    binding: "NOTIFICATION_DB（apps/server/wrangler.jsonc）",
    // 该目录顶层只放通知库的迁移；USER_DB 的在 users/ 子目录，sql-dir 不递归。
    migrations: "apps/server/migrations",
    context: "apps/server/src/routes/notifications",
  },
  "bot-owner-do": {
    title: "BotOwner DO",
    engine: "Cloudflare Durable Object SQLite（每所有者一实例）",
    binding: "BOT_OWNER → BotOwner（apps/bot/wrangler.jsonc）",
    kind: "do-ts-sets",
    migrations: "contexts/bot/src/infrastructure/sqlite/migrationSets.ts",
    // 与组合根 apps/bot/src/owner/migrationSets.ts 的 OWNER_MIGRATION_SETS 同序；execution-target 的集自 SIG-140、model-access 的集自 SIG-141、skills 的集自 SIG-142、connectors 的集自 SIG-143、routines 的集自 SIG-144 同住这个 DO（trade-execution 的集 SIG-87 → SIG-88 搬去 execution-owner-do）
    sources: [
      {
        migrations: "contexts/bot/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["OWNER_OUTBOX_MIGRATIONS", "BOT_MIGRATIONS"],
      },
      {
        migrations: "contexts/execution-target/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["EXECUTION_TARGET_MIGRATIONS"],
      },
      {
        migrations: "contexts/model-access/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["MODEL_ACCESS_MIGRATIONS"],
      },
      {
        migrations: "contexts/skills/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["SKILLS_MIGRATIONS"],
      },
      {
        migrations: "contexts/connectors/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["CONNECTORS_MIGRATIONS"],
      },
      {
        migrations: "contexts/routines/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["ROUTINES_MIGRATIONS"],
      },
    ],
    context: "contexts/bot",
  },
  "execution-owner-do": {
    title: "ExecutionOwner DO",
    engine: "Cloudflare Durable Object SQLite（每所有者一实例）",
    binding: "EXECUTION_OWNER → ExecutionOwner（apps/execution/wrangler.jsonc）",
    kind: "do-ts-sets",
    migrations: "contexts/trade-execution/src/infrastructure/sqlite/migrationSets.ts",
    // 交易执行环境（ADR-0320，SIG-88）：trade-execution 的集独占这个 DO；事务 outbox 表由 `ensureOutboxSchema` 建（@sigla/durable-work）
    sources: [
      {
        migrations: "contexts/trade-execution/src/infrastructure/sqlite/migrationSets.ts",
        exports: ["TRADE_EXECUTION_MIGRATIONS"],
      },
    ],
    context: "contexts/trade-execution",
  },
  "strategy-owner-do": {
    title: "StrategyOwner DO",
    kind: "do-ts-array",
    engine: "Cloudflare Durable Object SQLite（每所有者一实例）",
    binding: "STRATEGY_OWNER → StrategyOwner（apps/strategy/wrangler.jsonc）",
    migrations: "contexts/strategy/src/infrastructure/sqlite/migrations.ts",
    export: "STRATEGY_SCHEMA_MIGRATIONS",
    context: "contexts/strategy",
  },
  "strategy-collector-do": {
    title: "ArchiveCollector DO",
    kind: "do-ts-array",
    engine: "Cloudflare Durable Object SQLite（全局单例）",
    binding: "ARCHIVE_COLLECTOR → ArchiveCollector（apps/strategy/wrangler.jsonc）",
    migrations: "contexts/strategy/src/infrastructure/sqlite/collectorMigrations.ts",
    export: "ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS",
    context: "contexts/strategy",
  },
};

// 已部署、按约定 12 应有字典但尚未建的存储（键 = wrangler 绑定名）。只减不增：建好字典 → 挪进 STORES、删掉这里。
// `pnpm arch:audit` 的「数据字典登记」探针放行这里的条目，但要求它们出现在 docs/data/README.md 总览里。
export const PENDING_STORES = {
  NOTIFICATION_STREAM:
    "NotificationStream DO 的 SQLite（apps/server/src/routes/notifications/fillWindows.ts 建表，非版本数组）——字典另票",
  RECALL_EVAL:
    "RecallEvalIndex DO（apps/bot，SIGLA-2021，只在 staging 绑定）：openOwnerDatabase 建表，结构同 BotOwner DO（见 bot-owner-do 字典），只灌冻结的合成快照——要不要单独建字典由 Bot 负责人定",
};

// 没有表结构的存储（R2 / KV / 只用 DO KV API 的 DO）：不生成字典，键空间写在 docs/data/README.md 总览里。
export const UNTABULATED_STORES = {
  PAIRING_SESSION: "PairingSession DO：只用 ctx.storage KV API（单键 state）",
  PHONE_SIGN_INBOX: "PhoneSignInbox DO：只用 ctx.storage KV API（request:* / removals）",
  MARKET_ARCHIVE: "R2 行情归档",
  BACKTEST_RESULTS: "R2 回测全量结果",
  BOT_CONFIG: "KV 运行配置",
  COMPUTER:
    "BotComputer DO（apps/bot，云电脑，SIGLA-2196 / 2199）：只用 ctx.storage 同步 KV API（单键 computer.state）+ alarm，不建表；结算游标等若改建 SQLite 表时再建字典",
  COMPUTER_WORKSPACE: "R2 云电脑工作区备份（apps/bot，SIGLA-2199）",
  BOT_ARCHIVE:
    "R2 冷归档正文（apps/bot，ADR-0328，SIG-138）：owners/<ownerId>/bots/<botId>/archive/<generation>.json.gz，位置索引在 BotOwner DO 的 bot_archive_messages",
  TELEGRAM_IDENTITY:
    "TelegramIdentity DO（apps/bot，Channel 身份索引兼入站闸门，ADR-0306 §3 / §8，SIGLA-2467 / SIGLA-2473）：只用 ctx.storage KV API（owner / window / unbound_hinted_at），不建表",
  USER_MEDIA: "R2 用户头像（SIGLA-1935）",
  DM_MEDIA: "R2 私信图片（私有桶、无公开域，SIGLA-2144）",
  SOCIAL_GROUP_BUCKET: "R2 群对象（私有桶、无公开域：图片 / 归档段 / 举报证据三前缀，SIGLA-2294）",
  ARTIFACTS: "R2 turbo 远程缓存（apps/turbo-cache，ADR-0316 §4，SIG-96）",
  SOCIAL_GROUP_FANOUT:
    "SocialGroupFanout DO（群扇出分片，ADR-0279）：无持久状态，只持 Hibernation WebSocket 与 attachment；SQLite 类只是平台要求，不建表",
};

// 登记条目的 wrangler 绑定名：取 binding 描述的首个 token（"BOT_OWNER → BotOwner（…）" → "BOT_OWNER"）。
export function bindingNameOf(store) {
  return store.binding.match(/^[A-Z0-9_]+/)?.[0] ?? null;
}

export function resolveStore(id) {
  const store = STORES[id];
  if (!store) {
    const known = Object.keys(STORES).join(", ");
    throw new Error(
      `未知存储 "${id}"。已登记：${known}（在 scripts/schema-docs/stores.mjs 登记新存储）`,
    );
  }
  return { id, ...store, outDir: `docs/data/${id}` };
}
