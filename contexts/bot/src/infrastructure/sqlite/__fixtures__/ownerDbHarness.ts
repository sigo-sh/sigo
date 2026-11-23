import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";
import type { ConditionTrigger, ScheduleTrigger } from "@sigla/routines/server";

import { openTestOwnerDatabase } from "./ownerDb";

// 主缝：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成 node:sqlite 替身。

export function setup(start = "2026-10-24T08:00:00.000Z") {
  const storage = createNodeSqliteOwnerStorage();
  let clock = new Date(start);
  let seq = 0;
  const repos = openTestOwnerDatabase(storage, {
    now: () => clock,
    newId: () => `id-${String((seq += 1)).padStart(3, "0")}`,
  });
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { storage, repos, advance, now: () => clock };
}

export const SCHEDULE: ScheduleTrigger = {
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Europe/Berlin",
};
export const CONDITION: ConditionTrigger = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.8" }],
};

export function seedBot(repos: Pick<ReturnType<typeof setup>["repos"], "bots">) {
  return repos.bots.create({
    name: "Scout",
    instructions: "watch BTC",
    avatar: { shape: "bull", color: "violet" },
    templateKey: null,
    templateVersion: null,
  });
}
