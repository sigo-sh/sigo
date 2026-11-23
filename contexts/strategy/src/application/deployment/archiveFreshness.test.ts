import { expect, it } from "vitest";

import { createDeploymentHarness, H4 } from "../__fixtures__/deploymentHarness";
import { SAMPLE_ARCHIVE_RANGE } from "../../infrastructure/archive/sampleArchive";
import { archiveStartProblem } from "./archiveFreshness";

it("覆盖索引声称已跟上时仍核实实际根，实际收盘超过阈值 1ms 就拒绝", async () => {
  const harness = createDeploymentHarness();
  const deadline = SAMPLE_ARCHIVE_RANGE.to + 2 * H4;
  harness.publish(deadline);
  expect((await harness.deps.coverage.market("BTC"))?.candles["4h"]?.to).toBe(deadline);

  expect(await archiveStartProblem(harness.deps, SAMPLE_ARCHIVE_RANGE, deadline)).toBeNull();
  expect(await archiveStartProblem(harness.deps, SAMPLE_ARCHIVE_RANGE, deadline + 1)).toMatchObject(
    {
      code: "no_market_data",
      archiveStale: true,
    },
  );
});
