import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openTradeExecutionDatabase } from "../tradeExecutionDatabase";

// 主缝：真实 schema（本 context 的迁移集）+ 真实 repository，只把 DO 的 SqlStorage 换成 node:sqlite 替身。

export function setup(start = "2026-10-24T08:00:00.000Z") {
  const storage = createNodeSqliteOwnerStorage();
  let clock = new Date(start);
  let seq = 0;
  const repos = openTradeExecutionDatabase(storage, {
    now: () => clock,
    newId: () => `id-${String((seq += 1)).padStart(3, "0")}`,
  });
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { storage, repos, advance, now: () => clock };
}
