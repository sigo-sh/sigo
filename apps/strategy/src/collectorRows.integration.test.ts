import { env, runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";

import { measureMinuteRows, measureOtherRows } from "../tests/testing/collectorRows";

it("1m 收盘采集、确认和清理的行写入预算（179 币）", async () => {
  const collector = env.ARCHIVE_COLLECTOR.getByName("collector-row-writes");
  const [hour] = await runInDurableObject(collector, (_, { storage }) =>
    measureMinuteRows(storage, 1),
  );
  expect(hour?.reduce((sum, count) => sum + count, 0)).toBeLessThan(1_000);
});

it("测量 assetCtx 与预测资金费率缓冲维护（179 币）", async () => {
  const collector = env.ARCHIVE_COLLECTOR.getByName("other-collector-row-writes");
  const [hour] = await runInDurableObject(collector, (_, { storage }) =>
    measureOtherRows(storage, 1),
  );
  expect(hour?.[0]).toBeLessThanOrEqual(400);
  expect(hour?.slice(1).reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(650);
});
