// 性能门禁（SIGO-154）：接缝 A 上的绝对要求。基线比较见 perf-baseline.test.ts。
import { afterEach, describe, expect, test } from "vitest";

import { mountForTest } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { compose, resetSyntheticIme } from "./testing/ime.ts";
import { probeFrame } from "./testing/perf.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  resetSyntheticIme();
});

/** 预编辑串在宿主里是否已排版可见（innerText 不含 display:none 的内容，也不含输入框的值）。 */
function preeditVisible(m: Mounted, text: string): boolean {
  return m.host.innerText.replaceAll(/\s/g, "").includes(text);
}

describe("组合更新在下一动画帧内画出", () => {
  test("每次组合更新后的第一帧里预编辑串已可见", async () => {
    mounted = await mountForTest({ cols: 80, rows: 24 });
    const m = mounted;
    m.view.focus();
    // 逐字母打拼音：每次更新都必须在紧接着的那一帧里画出来，不能拖到后面的帧或定时器。
    const steps = ["n", "ni", "nih", "niha", "nihao"];
    for (const text of steps) {
      const probe = await probeFrame(
        () => compose(text),
        () => preeditVisible(m, text),
      );
      expect(probe.observed, `「${text}」没有在下一帧画出`).toBe(true);
    }
  });
});
