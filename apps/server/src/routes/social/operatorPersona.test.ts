/**
 * 运营账号身份查询的 60 秒缓存语义（ADR-0283 §6，SIGLA-2312）：命中窗口内不再查目录，
 * 过期后重新查；停用后下一次查询返回 null（群内写操作据此降级成普通成员）。
 */
import { describe, expect, it } from "vitest";

import { resolvePersonaOperatorId } from "./operatorPersona";

interface FakeCache extends NonNullable<Parameters<typeof resolvePersonaOperatorId>[3]> {
  readonly entries: Map<string, Response>;
}

function fakeCache(): FakeCache {
  const entries = new Map<string, Response>();
  return {
    entries,
    async match(key) {
      return entries.get(key);
    },
    async put(key, response) {
      entries.set(key, response);
    },
  };
}

function fakeDb(operator: { operatorId: string; status: "active" | "disabled" } | null) {
  let queries = 0;
  const row =
    operator === null
      ? null
      : {
          operator_id: operator.operatorId,
          email: "ops@sigla.pro",
          display_name: "Ops",
          role: "reviewer",
          status: operator.status,
          persona_user_id: "persona-1",
          created_by: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        };
  const db = {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              queries += 1;
              return row;
            },
          };
        },
      };
    },
  };
  return { db: db as never, queries: () => queries };
}

describe("运营身份现查", () => {
  it("命中窗口内复用缓存，60 秒后重新查；停用后返回 null", async () => {
    const cache = fakeCache();
    const active = fakeDb({ operatorId: "op-1", status: "active" });
    const start = 1_000_000;

    expect(await resolvePersonaOperatorId(active.db, "persona-1", start, cache)).toBe("op-1");
    expect(active.queries()).toBe(1);
    expect(await resolvePersonaOperatorId(active.db, "persona-1", start + 59_999, cache)).toBe(
      "op-1",
    );
    expect(active.queries()).toBe(1);
    expect(await resolvePersonaOperatorId(active.db, "persona-1", start + 60_000, cache)).toBe(
      "op-1",
    );
    expect(active.queries()).toBe(2);

    const disabled = fakeDb({ operatorId: "op-1", status: "disabled" });
    expect(
      await resolvePersonaOperatorId(disabled.db, "persona-1", start + 120_000, cache),
    ).toBeNull();
  });

  it("目录里没有绑定 → null，且同样缓存（不会每个 50ms 窗口都查 D1）", async () => {
    const cache = fakeCache();
    const none = fakeDb(null);
    expect(await resolvePersonaOperatorId(none.db, "persona-2", 0, cache)).toBeNull();
    expect(await resolvePersonaOperatorId(none.db, "persona-2", 30_000, cache)).toBeNull();
    expect(none.queries()).toBe(1);
  });
});
