// 入库产物必须等于从源重新生成的结果：改源忘生成、或手改产物，都在这里红。
import fs from "node:fs";

import { outputPath, OUTPUTS, renderOutput } from "./outputs";

describe("生成产物与 packages/design-tokens 一致", () => {
  it.each(Object.keys(OUTPUTS) as (keyof typeof OUTPUTS)[])("%s", async (relative) => {
    const onDisk = fs.readFileSync(outputPath(relative), "utf8");
    expect(onDisk, "过期：跑 pnpm --filter @sigla/design-system tokens").toBe(
      await renderOutput(relative),
    );
  });
});
