import {
  index,
  integer,
  SQLiteColumn,
  sqliteTable,
  text,
  type SQLiteTableWithColumns,
} from "drizzle-orm/sqlite-core";

// 列名显式写 snake_case，运行时与 drizzle-kit 都不依赖 casing 配置。
export const environmentLinks: SQLiteTableWithColumns<{
  name: "environment_links";
  schema: undefined;
  columns: {
    environmentId: SQLiteColumn<
      {
        name: "environment_id";
        tableName: "environment_links";
        dataType: "string";
        columnType: "SQLiteText";
        data: string;
        driverParam: string;
        notNull: true;
        hasDefault: false;
        isPrimaryKey: true;
        isAutoincrement: false;
        hasRuntimeDefault: false;
        enumValues: [string, ...string[]];
        baseColumn: never;
        identity: undefined;
        generated: undefined;
      },
      {},
      {
        length: number | undefined;
      }
    >;
    accountId: SQLiteColumn<
      {
        name: "account_id";
        tableName: "environment_links";
        dataType: "string";
        columnType: "SQLiteText";
        data: string;
        driverParam: string;
        notNull: true;
        hasDefault: false;
        isPrimaryKey: false;
        isAutoincrement: false;
        hasRuntimeDefault: false;
        enumValues: [string, ...string[]];
        baseColumn: never;
        identity: undefined;
        generated: undefined;
      },
      {},
      {
        length: number | undefined;
      }
    >;
    publicKey: SQLiteColumn<
      {
        name: "public_key";
        tableName: "environment_links";
        dataType: "string";
        columnType: "SQLiteText";
        data: string;
        driverParam: string;
        notNull: true;
        hasDefault: false;
        isPrimaryKey: false;
        isAutoincrement: false;
        hasRuntimeDefault: false;
        enumValues: [string, ...string[]];
        baseColumn: never;
        identity: undefined;
        generated: undefined;
      },
      {},
      {
        length: number | undefined;
      }
    >;
    name: SQLiteColumn<
      {
        name: "name";
        tableName: "environment_links";
        dataType: "string";
        columnType: "SQLiteText";
        data: string;
        driverParam: string;
        notNull: false;
        hasDefault: false;
        isPrimaryKey: false;
        isAutoincrement: false;
        hasRuntimeDefault: false;
        enumValues: [string, ...string[]];
        baseColumn: never;
        identity: undefined;
        generated: undefined;
      },
      {},
      {
        length: number | undefined;
      }
    >;
    linkedAt: SQLiteColumn<{
      name: "linked_at";
      tableName: "environment_links";
      dataType: "date";
      columnType: "SQLiteTimestamp";
      data: Date;
      driverParam: number;
      notNull: true;
      hasDefault: false;
      isPrimaryKey: false;
      isAutoincrement: false;
      hasRuntimeDefault: false;
      enumValues: undefined;
      baseColumn: never;
      identity: undefined;
      generated: undefined;
    }>;
  };
  dialect: "sqlite";
}> = sqliteTable(
  "environment_links",
  {
    environmentId: text("environment_id").primaryKey(),
    // accounts context 落地后补外键；现在先存账号标识文本。
    accountId: text("account_id").notNull(),
    publicKey: text("public_key").notNull(),
    // 「我的电脑」里显示的名字，由环境登记时上报（主机名）；旧的 HERDBEAT_ACCOUNTS 链接为空。
    name: text("name"),
    linkedAt: integer("linked_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("environment_links_account_id_idx").on(table.accountId)],
);
