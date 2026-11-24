import type { BuildColumns, ColumnBuilderBase, IsPrimaryKey, NotNull } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type SQLiteBooleanBuilderInitial,
  type SQLiteIntegerBuilderInitial,
  type SQLiteTableWithColumns,
  type SQLiteTextBuilderInitial,
  type SQLiteTimestampBuilderInitial,
} from "drizzle-orm/sqlite-core";

// accounts context 在共享 D1 库里的表。better-auth 经 drizzleAdapter 读写，模型名到表的映射见 auth.ts。
// 表名按领域语言：better-auth 的 user 是 Account，session 是 AccountSession，account 是第三方登录身份。
// 列名显式写 snake_case；isolatedDeclarations 要求导出带显式类型，下面的别名只为缩短这些注解。

type Text<N extends string> = SQLiteTextBuilderInitial<
  N,
  [string, ...string[]],
  number | undefined
>;
type Id = IsPrimaryKey<NotNull<Text<"id">>>;
type Timestamp<N extends string> = SQLiteTimestampBuilderInitial<N>;
type Table<N extends string, C extends Record<string, ColumnBuilderBase>> = SQLiteTableWithColumns<{
  name: N;
  schema: undefined;
  columns: BuildColumns<N, C, "sqlite">;
  dialect: "sqlite";
}>;

const timestamp = <N extends string>(name: N): Timestamp<N> =>
  integer(name, { mode: "timestamp_ms" });

export const accounts: Table<
  "accounts",
  {
    id: Id;
    name: NotNull<Text<"name">>;
    email: NotNull<Text<"email">>;
    emailVerified: NotNull<SQLiteBooleanBuilderInitial<"email_verified">>;
    image: Text<"image">;
    createdAt: NotNull<Timestamp<"created_at">>;
    updatedAt: NotNull<Timestamp<"updated_at">>;
  }
> = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const accountSessions: Table<
  "account_sessions",
  {
    id: Id;
    accountId: NotNull<Text<"account_id">>;
    token: NotNull<Text<"token">>;
    expiresAt: NotNull<Timestamp<"expires_at">>;
    ipAddress: Text<"ip_address">;
    userAgent: Text<"user_agent">;
    createdAt: NotNull<Timestamp<"created_at">>;
    updatedAt: NotNull<Timestamp<"updated_at">>;
  }
> = sqliteTable(
  "account_sessions",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [index("account_sessions_account_id_idx").on(table.accountId)],
);

/** 账号绑定的第三方登录身份（GitHub、Google、Apple）。better-auth 称为 account。 */
export const accountIdentities: Table<
  "account_identities",
  {
    id: Id;
    ownerAccountId: NotNull<Text<"account_id">>;
    providerId: NotNull<Text<"provider_id">>;
    providerAccountId: NotNull<Text<"provider_account_id">>;
    accessToken: Text<"access_token">;
    refreshToken: Text<"refresh_token">;
    idToken: Text<"id_token">;
    accessTokenExpiresAt: Timestamp<"access_token_expires_at">;
    refreshTokenExpiresAt: Timestamp<"refresh_token_expires_at">;
    scope: Text<"scope">;
    password: Text<"password">;
    createdAt: NotNull<Timestamp<"created_at">>;
    updatedAt: NotNull<Timestamp<"updated_at">>;
  }
> = sqliteTable(
  "account_identities",
  {
    id: text("id").primaryKey(),
    // JS 键不能叫 accountId：better-auth 的身份模型自带同名字段（第三方 id），映射会串。
    ownerAccountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    // better-auth 的必备列；Herdbeat 不做密码登录，始终为空。
    password: text("password"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [
    index("account_identities_account_id_idx").on(table.ownerAccountId),
    // 同一个第三方身份只能挂在一个账号上。
    uniqueIndex("account_identities_provider_idx").on(table.providerId, table.providerAccountId),
  ],
);

/** OAuth state、一次性交接 token 等短期凭据。 */
export const authVerifications: Table<
  "auth_verifications",
  {
    id: Id;
    identifier: NotNull<Text<"identifier">>;
    value: NotNull<Text<"value">>;
    expiresAt: NotNull<Timestamp<"expires_at">>;
    createdAt: NotNull<Timestamp<"created_at">>;
    updatedAt: NotNull<Timestamp<"updated_at">>;
  }
> = sqliteTable(
  "auth_verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [index("auth_verifications_identifier_idx").on(table.identifier)],
);

/** 账号 JWT 的签名钥（JWKS）。私钥由 better-auth 用服务密钥加密后存放。 */
export const signingKeys: Table<
  "signing_keys",
  {
    id: Id;
    publicKey: NotNull<Text<"public_key">>;
    privateKey: NotNull<Text<"private_key">>;
    alg: Text<"alg">;
    crv: Text<"crv">;
    createdAt: NotNull<Timestamp<"created_at">>;
    expiresAt: Timestamp<"expires_at">;
  }
> = sqliteTable("signing_keys", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  alg: text("alg"),
  crv: text("crv"),
  createdAt: timestamp("created_at").notNull(),
  expiresAt: timestamp("expires_at"),
});

/** 限流计数；key 含 cf-connecting-ip 与路径。 */
export const rateLimits: Table<
  "rate_limits",
  {
    id: Id;
    key: NotNull<Text<"key">>;
    count: NotNull<SQLiteIntegerBuilderInitial<"count">>;
    lastRequest: NotNull<SQLiteIntegerBuilderInitial<"last_request">>;
  }
> = sqliteTable("rate_limits", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
});

/** `herdbeat login` 的设备码（RFC 8628，DeviceAuthorization）。better-auth 称为 deviceCode。 */
export const deviceAuthorizations: Table<
  "device_authorizations",
  {
    id: Id;
    deviceCode: NotNull<Text<"device_code">>;
    userCode: NotNull<Text<"user_code">>;
    accountId: Text<"account_id">;
    expiresAt: NotNull<Timestamp<"expires_at">>;
    status: NotNull<Text<"status">>;
    lastPolledAt: Timestamp<"last_polled_at">;
    pollingInterval: SQLiteIntegerBuilderInitial<"polling_interval">;
    clientId: Text<"client_id">;
    scope: Text<"scope">;
  }
> = sqliteTable("device_authorizations", {
  id: text("id").primaryKey(),
  deviceCode: text("device_code").notNull().unique(),
  userCode: text("user_code").notNull().unique(),
  // Web 确认页认领短码的账号；确认前为空。
  accountId: text("account_id").references(() => accounts.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  status: text("status").notNull(),
  lastPolledAt: timestamp("last_polled_at"),
  pollingInterval: integer("polling_interval"),
  clientId: text("client_id"),
  scope: text("scope"),
});
