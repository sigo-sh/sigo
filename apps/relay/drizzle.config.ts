import { defineConfig } from "drizzle-kit";

// 只用于生成 SQL；应用迁移交给 `wrangler d1 migrations apply`，本地与自建部署同一路径。
// HERDBEAT_MIGRATIONS_OUT 仅供 db:check 在临时目录里检测 schema 漂移。
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: process.env.HERDBEAT_MIGRATIONS_OUT ?? "./migrations",
});
