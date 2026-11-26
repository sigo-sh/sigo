import { environmentLinks } from "@sigo/relay/schema";
import type { BuildColumns, ColumnBuilderBase, NotNull } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  type SQLiteTableWithColumns,
  type SQLiteTextBuilderInitial,
  type SQLiteTimestampBuilderInitial,
} from "drizzle-orm/sqlite-core";

// 推送网关在共享 D1 库里的表：只有推送 token 和转发记录，没有标题、问题文本或终端内容。
// 两张表都随 EnvironmentLink 级联删除（账号删除、环境解除后网关不再持有它的 token）。
// 列名显式写 snake_case；isolatedDeclarations 要求导出带显式类型，下面的别名只为缩短这些注解。

type Text<N extends string> = SQLiteTextBuilderInitial<
  N,
  [string, ...string[]],
  number | undefined
>;
type Timestamp<N extends string> = SQLiteTimestampBuilderInitial<N>;
type Table<N extends string, C extends Record<string, ColumnBuilderBase>> = SQLiteTableWithColumns<{
  name: N;
  schema: undefined;
  columns: BuildColumns<N, C, "sqlite">;
  dialect: "sqlite";
}>;

const timestamp = <N extends string>(name: N): Timestamp<N> =>
  integer(name, { mode: "timestamp_ms" });

/** 环境登记到网关的设备推送 token：(环境, 设备) 一行，设备被环境撤销时由 Companion 删除。 */
export const pushRegistrations: Table<
  "push_registrations",
  {
    environmentId: NotNull<Text<"environment_id">>;
    device: NotNull<Text<"device">>;
    token: NotNull<Text<"token">>;
    platform: NotNull<Text<"platform">>;
    registeredAt: NotNull<Timestamp<"registered_at">>;
  }
> = sqliteTable(
  "push_registrations",
  {
    environmentId: text("environment_id")
      .notNull()
      .references(() => environmentLinks.environmentId, { onDelete: "cascade" }),
    device: text("device").notNull(),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    registeredAt: timestamp("registered_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.environmentId, table.device] })],
);

/**
 * 转发记录：哪次转发（环境给的 id）发给了哪台设备、Expo 回的 ticket。重放同一 id 即拒绝；
 * 查回执时只认本环境转发过的 ticket。保留 PUSH_FORWARD_RETENTION_MS 后清理。
 */
export const pushForwards: Table<
  "push_forwards",
  {
    environmentId: NotNull<Text<"environment_id">>;
    id: NotNull<Text<"id">>;
    device: NotNull<Text<"device">>;
    ticket: Text<"ticket">;
    forwardedAt: NotNull<Timestamp<"forwarded_at">>;
  }
> = sqliteTable(
  "push_forwards",
  {
    environmentId: text("environment_id")
      .notNull()
      .references(() => environmentLinks.environmentId, { onDelete: "cascade" }),
    id: text("id").notNull(),
    device: text("device").notNull(),
    ticket: text("ticket"),
    forwardedAt: timestamp("forwarded_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.environmentId, table.id] }),
    index("push_forwards_ticket_idx").on(table.environmentId, table.ticket),
    index("push_forwards_forwarded_at_idx").on(table.forwardedAt),
  ],
);
