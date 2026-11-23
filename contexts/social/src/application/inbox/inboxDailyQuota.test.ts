// 收件箱日额度（SIGLA-2138）：按 UTC 日取一格，到上限不再落行。
import { beforeEach, describe, expect, it } from "vitest";

import { INBOX_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { consumeDailyQuota, DM_REQUEST_QUOTA_COUNTER } from "./inboxDailyQuota";

const DAY = "2026-11-08";
let inbox: ChannelStorage;

function consume(limit: number, day = DAY) {
  return consumeDailyQuota(inbox, { day, counter: DM_REQUEST_QUOTA_COUNTER, limit });
}

beforeEach(() => {
  inbox = createNodeSqliteStorage();
  migrateChannelSchema(inbox, INBOX_SCHEMA_MIGRATIONS, () => new Date("2026-11-08T00:00:00.000Z"));
});

describe("consumeDailyQuota", () => {
  it("逐格放行到上限，之后一律拒绝且不再累加", () => {
    expect(consume(2)).toEqual({ allowed: true, used: 1 });
    expect(consume(2)).toEqual({ allowed: true, used: 2 });
    expect(consume(2)).toEqual({ allowed: false, used: 2 });
    expect(consume(2)).toEqual({ allowed: false, used: 2 });
  });

  it("换一天重新起算", () => {
    consume(1);
    expect(consume(1)).toMatchObject({ allowed: false, used: 1 });
    expect(consume(1, "2026-11-09")).toEqual({ allowed: true, used: 1 });
  });
});
