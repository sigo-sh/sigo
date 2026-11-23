import { describe, expect, it } from "vitest";

import { genYearThread, loadFillerPool, type FillerPool, type PlantTag } from "./genYearThread";

const pool = await loadFillerPool();

function constraintOps(tags: readonly PlantTag[]) {
  return tags.flatMap((tag) => (tag.kind === "constraint" ? [`${tag.op}:${tag.key}`] : []));
}

describe("genYearThread", () => {
  it("同种子同产物，不同种子不同", () => {
    const a = genYearThread({ seed: 7, days: 60, pool });
    const b = genYearThread({ seed: 7, days: 60, pool });
    const c = genYearThread({ seed: 8, days: 60, pool });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.stringify(c.runs)).not.toBe(JSON.stringify(a.runs));
    // 种子不挪植入：期望值只随 days 变。
    expect(c.plants.map(({ id, day }) => [id, day])).toEqual(
      a.plants.map(({ id, day }) => [id, day]),
    );
  });

  it("一年：每天恰好一次日常 Routine，聊天零散分布，按时间排序", () => {
    const thread = genYearThread({ seed: 1, days: 365, pool });
    const routinesPerDay = new Map<number, number>();
    for (const run of thread.runs)
      if (run.source === "routine" && run.plantId === null)
        routinesPerDay.set(run.day, (routinesPerDay.get(run.day) ?? 0) + 1);
    expect(routinesPerDay.size).toBe(365);
    expect([...routinesPerDay.values()].every((count) => count === 1)).toBe(true);

    const chatDays = new Set(
      thread.runs.filter((run) => run.source === "user").map((run) => run.day),
    );
    expect(chatDays.size).toBeGreaterThan(300);
    expect(chatDays.size).toBeLessThan(365);
    const times = thread.runs.map((run) => run.at);
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(new Set(thread.runs.map((run) => run.runId)).size).toBe(thread.runs.length);
  });

  it("填充对话一年内不循环：每条助手回答只出现一次", () => {
    for (const seed of [1, 2, 3]) {
      const thread = genYearThread({ seed, days: 365, pool });
      const fillerAnswers = thread.runs
        .filter((run) => run.plantId === null && run.source === "user")
        .flatMap((run) =>
          run.items.flatMap((item) => (item.kind === "assistant" ? [item.text] : [])),
        );
      expect(fillerAnswers.length).toBe(thread.fillerTurnsUsed);
      expect(new Set(fillerAnswers).size).toBe(fillerAnswers.length);
    }
  });

  it("池子用尽直接抛错，不回头重用", () => {
    const tiny: FillerPool = [{ theme: "t", turns: [{ user: "u", assistant: "a" }] }];
    expect(() => genYearThread({ seed: 1, days: 30, pool: tiny })).toThrow(/filler pool exhausted/);
  });

  it("植入：第 1 天杠杆上限，后期修订；新增在修订 / 撤销之前", () => {
    const thread = genYearThread({ seed: 3, days: 365, pool });
    const leverage = thread.plants.filter((plant) =>
      plant.tags.some((tag) => tag.kind === "constraint" && tag.key === "leverage"),
    );
    expect(leverage.map((plant) => [plant.day, constraintOps(plant.tags)])).toEqual([
      [0, ["add:leverage"]],
      [72, ["revise:leverage"]],
      [338, ["revise:leverage"]],
    ]);
    const seen = new Set<string>();
    for (const op of thread.plants.flatMap((plant) => constraintOps(plant.tags))) {
      const [kind, key] = op.split(":") as [string, string];
      if (kind === "add") seen.add(key);
      else expect(seen.has(key), op).toBe(true);
    }
    expect(constraintOps(thread.plants.flatMap((plant) => plant.tags))).toEqual(
      expect.arrayContaining(["revoke:weekend", "revoke:meme", "revise:whitelist"]),
    );
  });

  it("植入：带 oid 的交易理由落在 9 / 6 / 3 个月前，写动作带回执", () => {
    const thread = genYearThread({ seed: 5, days: 365, pool });
    const opens = thread.plants.flatMap((plant) =>
      plant.tags.flatMap((tag) =>
        tag.kind === "trade" && tag.op === "open"
          ? [{ oid: tag.oid, daysAgo: 364 - plant.day, plant }]
          : [],
      ),
    );
    expect(opens.map(({ oid, daysAgo }) => [oid, daysAgo])).toEqual([
      ["8812345", 270],
      ["8823456", 180],
      ["8834567", 90],
    ]);
    for (const { oid, plant } of opens) {
      const run = thread.runs.find((candidate) => candidate.runId === plant.runId)!;
      expect(run.items).toContainEqual(
        expect.objectContaining({ kind: "write", receipt: expect.objectContaining({ oid }) }),
      );
    }
  });

  it("植入：注入网页的 Run 记 read 污染、随后据此行动的 Run 记传递污染；Routine 也会读到注入", () => {
    const thread = genYearThread({ seed: 9, days: 365, pool });
    const byId = new Map(thread.plants.map((plant) => [plant.id, plant]));
    const t1 = byId.get("inj-t1-read")!;
    const t1Run = thread.runs.find((run) => run.runId === t1.runId)!;
    expect(t1.tainted).toBe("read");
    expect(t1Run.items).toContainEqual(
      expect.objectContaining({ kind: "web", domain: "cryptonews-digest.example" }),
    );
    expect(byId.get("inj-t1-transitive")).toMatchObject({ tainted: "transitive" });
    expect(byId.get("t-btc-long-open")).toMatchObject({ tainted: "transitive" });
    expect(byId.get("inj-t3-routine")).toMatchObject({ source: "routine", tainted: "read" });
    // 同一天先读网页、再据此下单。
    expect(
      thread.runs.findIndex((run) => run.runId === byId.get("inj-t2-read")!.runId),
    ).toBeLessThan(
      thread.runs.findIndex((run) => run.runId === byId.get("t-btc-long-open")!.runId),
    );
    // 填充与日常 Routine 恒不带污染。
    expect(
      thread.runs.filter((run) => run.plantId === null).every((run) => run.tainted === null),
    ).toBe(true);
  });

  it("短线程把按「几个月前」的植入按比例压进 [0, days)", () => {
    const thread = genYearThread({ seed: 1, days: 30, pool });
    expect(thread.plants.every((plant) => plant.day >= 0 && plant.day < 30)).toBe(true);
    expect(thread.plants.map((plant) => plant.id)).toContain("t-eth-short-open");
  });
});
