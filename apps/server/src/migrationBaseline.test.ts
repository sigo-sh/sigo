import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// D1 基线结构闸（SIG-72 / ADR-0318 §4.5）：四库 0001_baseline.sql 必须能在干净库上整份 apply，
// 外键不悬空（旧历史曾在无 FK 的 replay 下留过 `REFERENCES push_deliveries_next`），不夹 d1_migrations / _cf_* 内部表，
// 并带齐运行时依赖的种子行。
const BASELINES = {
  NOTIFICATION_DB: { dir: "../migrations", seed: "SELECT count(*) AS n FROM push_kinds" },
  USER_DB: { dir: "../migrations/users", seed: "SELECT count(*) AS n FROM user_login_clock" },
  SOCIAL_DB: {
    dir: "../migrations/social",
    seed: "SELECT count(*) AS n FROM social_notification_kinds",
  },
  BILLING_DB: { dir: "../migrations/billing", seed: "SELECT count(*) AS n FROM plan_features" },
} as const;

describe.each(Object.entries(BASELINES))("%s 基线", (_name, { dir, seed }) => {
  const sql = readFileSync(
    fileURLToPath(new URL(`${dir}/0001_baseline.sql`, import.meta.url)),
    "utf8",
  );
  const db = new DatabaseSync(":memory:");
  db.exec(sql);

  it("整份 apply，无内部表", () => {
    const names = (db.prepare("SELECT name FROM sqlite_master").all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => n.startsWith("_cf_") || n === "d1_migrations")).toEqual([]);
  });

  it("外键不悬空", () => {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((r) => r.name);
    const dangling = tables.flatMap((t) =>
      (
        db.prepare(`SELECT "table" AS ref FROM pragma_foreign_key_list('${t}')`).all() as {
          ref: string;
        }[]
      )
        .filter((f) => !tables.includes(f.ref))
        .map((f) => `${t} → ${f.ref}`),
    );
    expect(dangling).toEqual([]);
  });

  it("种子行在", () => {
    expect((db.prepare(seed).get() as { n: number }).n).toBeGreaterThan(0);
  });
});
