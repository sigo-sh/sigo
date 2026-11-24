import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// 列名显式写 snake_case，运行时与 drizzle-kit 都不依赖 casing 配置。
export const environmentLinks = sqliteTable(
  "environment_links",
  {
    environmentId: text("environment_id").primaryKey(),
    // accounts context 落地后补外键；现在先存账号标识文本。
    accountId: text("account_id").notNull(),
    publicKey: text("public_key").notNull(),
    linkedAt: integer("linked_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("environment_links_account_id_idx").on(table.accountId)],
);
