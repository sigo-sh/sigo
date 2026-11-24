import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { Miniflare } from "miniflare";
import {
  linkEnvironment,
  listEnvironmentLinks,
  MAX_ENVIRONMENTS,
} from "@herdbeat/relay/server";
import { openDatabase, type Database } from "../src/database.js";
import { applyMigrations } from "./d1.js";

const key = (seed: string) => seed.padEnd(87, "k");

describe("environment_links on D1", () => {
  let mf: Miniflare;
  let db: Database;

  before(async () => {
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response(null); } };",
      d1Databases: { DB: randomUUID() },
    });
    const d1 = await mf.getD1Database("DB");
    await applyMigrations(d1);
    // Miniflare 返回的是 workers-types 的 D1Database 代理，与 Worker 内的 binding 同形。
    db = openDatabase(d1 as unknown as D1Database);
  });

  after(() => mf.dispose());

  beforeEach(async () => {
    await (await mf.getD1Database("DB")).exec("DELETE FROM environment_links");
  });

  test("同一环境用同一 key 重复登记保持幂等", async () => {
    const input = {
      accountId: "a",
      environmentId: randomUUID(),
      publicKey: key("a"),
    };
    assert.equal(await linkEnvironment(db, input), "linked");
    assert.equal(await linkEnvironment(db, input), "linked");
    assert.deepEqual(await listEnvironmentLinks(db, "a"), [
      input.environmentId,
    ]);
  });

  test("环境不能换 key 重链，也不能被其他账号登记", async () => {
    const environmentId = randomUUID();
    await linkEnvironment(db, {
      accountId: "a",
      environmentId,
      publicKey: key("a"),
    });
    assert.equal(
      await linkEnvironment(db, {
        accountId: "a",
        environmentId,
        publicKey: key("b"),
      }),
      "different_key",
    );
    assert.equal(
      await linkEnvironment(db, {
        accountId: "b",
        environmentId,
        publicKey: key("a"),
      }),
      "different_key",
    );
    assert.deepEqual(await listEnvironmentLinks(db, "b"), []);
  });

  test("并发登记不会超出账号配额，且不影响其他账号", async () => {
    const results = await Promise.all(
      Array.from({ length: MAX_ENVIRONMENTS + 8 }, () =>
        linkEnvironment(db, {
          accountId: "a",
          environmentId: randomUUID(),
          publicKey: key("a"),
        }),
      ),
    );
    assert.equal(
      results.filter((r) => r === "linked").length,
      MAX_ENVIRONMENTS,
    );
    assert.equal(results.filter((r) => r === "quota_reached").length, 8);
    assert.equal(
      (await listEnvironmentLinks(db, "a")).length,
      MAX_ENVIRONMENTS,
    );
    assert.equal(
      await linkEnvironment(db, {
        accountId: "b",
        environmentId: randomUUID(),
        publicKey: key("b"),
      }),
      "linked",
    );
  });
});
