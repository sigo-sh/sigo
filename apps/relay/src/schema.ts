// 共享 D1 库的完整 schema：汇总各 context 发布的表。
// drizzle-kit 从这里生成 migrations/，运行时也用它打开数据库。
// 新 context 拥有表时，在它的 `./schema` export 发布，并在这里加一行。
export * from "@sigo/relay/schema";
export * from "@sigo/accounts/schema";
export * from "@sigo/notifications/schema";
