import { environmentLinks } from "@sigo/relay/schema";
import type { BuildColumns, ColumnBuilderBase, IsPrimaryKey, NotNull } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type SQLiteIntegerBuilderInitial,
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
 * 转发记录：哪次转发（环境给的 id）发给了哪台设备的哪个 token、Expo 回的 ticket。重放同一 id 即拒绝；
 * 查回执时只认本环境转发过的 ticket，回执报 token 失效时只删仍是这个 token 的登记。
 * 保留 PUSH_FORWARD_RETENTION_MS 后清理。
 */
export const pushForwards: Table<
  "push_forwards",
  {
    environmentId: NotNull<Text<"environment_id">>;
    id: NotNull<Text<"id">>;
    device: NotNull<Text<"device">>;
    token: Text<"token">;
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
    token: text("token"),
    ticket: text("ticket"),
    forwardedAt: timestamp("forwarded_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.environmentId, table.id] }),
    index("push_forwards_ticket_idx").on(table.environmentId, table.ticket),
    index("push_forwards_forwarded_at_idx").on(table.forwardedAt),
  ],
);

type Integer<N extends string> = SQLiteIntegerBuilderInitial<N>;

/**
 * 实时活动：每台电脑最近一次上报的计数和最前一条（按安装号密封的 JSON）。随 EnvironmentLink 级联删除；
 * Companion 停止时删掉自己的一行，超过 LIVE_ACTIVITY_REPORT_TTL_MS 没刷新的不计入。
 */
export const liveActivityReports: Table<
  "live_activity_reports",
  {
    environmentId: IsPrimaryKey<NotNull<Text<"environment_id">>>;
    waiting: NotNull<Integer<"waiting">>;
    working: NotNull<Integer<"working">>;
    doneToday: NotNull<Integer<"done_today">>;
    frontSince: Integer<"front_since">;
    frontSealed: Text<"front_sealed">;
    reportedAt: NotNull<Timestamp<"reported_at">>;
  }
> = sqliteTable("live_activity_reports", {
  environmentId: text("environment_id")
    .primaryKey()
    .references(() => environmentLinks.environmentId, { onDelete: "cascade" }),
  waiting: integer("waiting").notNull(),
  working: integer("working").notNull(),
  doneToday: integer("done_today").notNull(),
  frontSince: integer("front_since"),
  frontSealed: text("front_sealed"),
  reportedAt: timestamp("reported_at").notNull(),
});

/**
 * 实时活动的安装：账号下一台手机一行，存 push-to-start token、当前实时活动的更新 token，
 * 以及网关推送决策要的状态（上次发出的 content-state、看到的最前一条、归零起点）。
 * 账号删除时由 accounts 的删除钩子清掉（notifications 不依赖 accounts 的表）。
 * 登录自建服务的手机没有官方账号：`accountId` 为空，计数来自它的推送凭据上报（SIGO-83），
 * 随推送安装删除。
 */
export const liveActivityInstallations: Table<
  "live_activity_installations",
  {
    installation: IsPrimaryKey<NotNull<Text<"installation">>>;
    accountId: Text<"account_id">;
    apnsEnvironment: NotNull<Text<"apns_environment">>;
    startToken: Text<"start_token">;
    activityToken: Text<"activity_token">;
    startedAt: Timestamp<"started_at">;
    sentState: Text<"sent_state">;
    frontSeen: Text<"front_seen">;
    waitingSeen: NotNull<Integer<"waiting_seen">>;
    zeroSince: Timestamp<"zero_since">;
    updatedAt: NotNull<Timestamp<"updated_at">>;
  }
> = sqliteTable(
  "live_activity_installations",
  {
    installation: text("installation").primaryKey(),
    accountId: text("account_id"),
    apnsEnvironment: text("apns_environment").notNull(),
    startToken: text("start_token"),
    activityToken: text("activity_token"),
    startedAt: timestamp("started_at"),
    sentState: text("sent_state"),
    frontSeen: text("front_seen"),
    waitingSeen: integer("waiting_seen").notNull(),
    zeroSince: timestamp("zero_since"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [index("live_activity_installations_account_id_idx").on(table.accountId)],
);

// ---- 自建服务经官方网关（SIGO-83）：只有官方网关用得到这几张表。----

/** 官方 App 的一个推送安装：安装号和安装密钥的 SHA-256。App 退出时整行删除，凭据随之失效。 */
export const pushInstallations: Table<
  "push_installations",
  {
    installation: IsPrimaryKey<NotNull<Text<"installation">>>;
    secretHash: NotNull<Text<"secret_hash">>;
    createdAt: NotNull<Timestamp<"created_at">>;
  }
> = sqliteTable("push_installations", {
  installation: text("installation").primaryKey(),
  secretHash: text("secret_hash").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

/**
 * 推送凭据：「App 安装 × 环境」一行，以手机给那台电脑的推送登记号为键。只存凭据的 SHA-256、
 * 推送 token 和限流窗口；随安装级联删除，电脑撤销设备时由 Companion 删除。
 */
export const pushCredentials: Table<
  "push_credentials",
  {
    registration: IsPrimaryKey<NotNull<Text<"registration">>>;
    installation: NotNull<Text<"installation">>;
    secretHash: NotNull<Text<"secret_hash">>;
    token: NotNull<Text<"token">>;
    platform: NotNull<Text<"platform">>;
    issuedAt: NotNull<Timestamp<"issued_at">>;
    windowStart: NotNull<Integer<"window_start">>;
    windowCount: NotNull<Integer<"window_count">>;
  }
> = sqliteTable(
  "push_credentials",
  {
    registration: text("registration").primaryKey(),
    installation: text("installation")
      .notNull()
      .references(() => pushInstallations.installation, { onDelete: "cascade" }),
    secretHash: text("secret_hash").notNull(),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    issuedAt: timestamp("issued_at").notNull(),
    windowStart: integer("window_start").notNull(),
    windowCount: integer("window_count").notNull(),
  },
  (table) => [
    uniqueIndex("push_credentials_secret_hash_idx").on(table.secretHash),
    index("push_credentials_installation_idx").on(table.installation),
  ],
);

/** 经凭据的转发记录：与 push_forwards 同义，按凭据（登记号）归属，随凭据删除。 */
export const pushCredentialForwards: Table<
  "push_credential_forwards",
  {
    registration: NotNull<Text<"registration">>;
    id: NotNull<Text<"id">>;
    token: Text<"token">;
    ticket: Text<"ticket">;
    forwardedAt: NotNull<Timestamp<"forwarded_at">>;
  }
> = sqliteTable(
  "push_credential_forwards",
  {
    registration: text("registration")
      .notNull()
      .references(() => pushCredentials.registration, { onDelete: "cascade" }),
    id: text("id").notNull(),
    token: text("token"),
    ticket: text("ticket"),
    forwardedAt: timestamp("forwarded_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.registration, table.id] }),
    index("push_credential_forwards_ticket_idx").on(table.registration, table.ticket),
    index("push_credential_forwards_forwarded_at_idx").on(table.forwardedAt),
  ],
);

/** 经凭据的实时活动上报：与 live_activity_reports 同义，一份凭据（一台电脑对一台手机）一行。 */
export const pushCredentialReports: Table<
  "push_credential_reports",
  {
    registration: IsPrimaryKey<NotNull<Text<"registration">>>;
    waiting: NotNull<Integer<"waiting">>;
    working: NotNull<Integer<"working">>;
    doneToday: NotNull<Integer<"done_today">>;
    frontSince: Integer<"front_since">;
    frontSealed: Text<"front_sealed">;
    reportedAt: NotNull<Timestamp<"reported_at">>;
  }
> = sqliteTable("push_credential_reports", {
  registration: text("registration")
    .primaryKey()
    .references(() => pushCredentials.registration, { onDelete: "cascade" }),
  waiting: integer("waiting").notNull(),
  working: integer("working").notNull(),
  doneToday: integer("done_today").notNull(),
  frontSince: integer("front_since"),
  frontSealed: text("front_sealed"),
  reportedAt: timestamp("reported_at").notNull(),
});
