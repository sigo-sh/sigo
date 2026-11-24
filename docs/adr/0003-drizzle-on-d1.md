---
status: accepted
---

# 云端数据统一用 Drizzle + D1

云侧 context（accounts、relay，以及后来上云的 notifications）共用一个 D1 库 `herdbeat`。schema 和迁移统一用 Drizzle 管理，better-auth 也通过 `drizzleAdapter` 接入，不用它内置的 Kysely D1 方言和 `getMigrations`。这样整个库只有一套 schema 语言、一条迁移历史和一个漂移检查门。自建部署也走同一条 wrangler 路径，不需要在 Worker 里另开迁移端点。

## 决定

- **表归 context**：各 context 在 `src/infrastructure/schema.ts` 定义自己的表，经 `./schema` export 发布。`apps/relay/src/schema.ts` 汇总全部表，运行时打开数据库和 drizzle-kit 生成迁移都用这一份 schema。列名在 schema 里显式写 snake_case，不依赖 `casing` 配置。
- **迁移**：`drizzle-kit generate` 生成 SQL，写到 `apps/relay/migrations/`（全库唯一的迁移目录）。本地、测试、远端和自建都用 `wrangler d1 migrations apply` 应用。`pnpm db:check` 在 `pnpm check` 里运行：在已提交迁移的副本上重新 generate，有任何新增或改动就失败。
- **原子性**：D1 不支持交互式事务。跨行不变量要么写成单条条件语句，要么放进同一个 `db.batch`（batch 在 D1 上是隐式事务）。不在 JS 里先读后写。
- **部署形态**：`wrangler.jsonc` 只写 `binding` 和 `database_name`，不提交 `database_id`，由 wrangler 首次部署时自动创建。DO 不再持久化数据，只管连接与隧道。
- **测试**：Miniflare 起一个全新 D1，按文件名顺序套用已提交的迁移，直接测试真实 SQL，不 mock 数据库。

## 考虑过的方案

- **better-auth 内置 Kysely D1 方言 + `getMigrations`**（ADR-0002 和 roadmap 原先的写法）：better-auth 内部的多步写入经 D1 `batch()` 保持原子。但迁移得靠 Worker 里的一个特权端点，而且只覆盖 better-auth 自己的表；我们自己的表还要另起一套迁移，库里就会有两个 schema 来源、两条迁移历史。否决。
- **`drizzle-kit migrate` 走 d1-http**：需要 Cloudflare API token，自建用户的 Deploy 按钮拿不到。否决。
- **每个 context 一个 D1 库**：最隔离，但「链接创建时校验配额」这类跨 context 不变量就没法用一条语句完成，自建用户还得多建几个库。否决。

## 后果

- better-auth 的 drizzleAdapter 在 D1 上只能关掉 `transaction`，它内部的多步写入（如注册时同时建 user 和 account）不再原子，中途失败可能留下孤儿行。我们自己的不变量不依赖这些写入的原子性；落地 accounts 时要实测这些失败路径，并记录在票里。
- 迁移只前进。删列、改名要拆成两次发布，见 deploy skill。
- 读副本和 D1 Sessions API 暂不开启，所有查询都走主库。
