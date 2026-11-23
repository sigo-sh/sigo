import assert from "node:assert/strict";
import { test } from "node:test";

import { mainThreadRafShare } from "./animation-leak-metrics.mjs";

// 形状照 `sample` 真实输出裁剪（SIGLA-892 修复前的主线程片段）。
const SAMPLE = [
  "Call graph:",
  "    2996 Thread_71425390: Main Thread   DispatchQueue_<multiple>",
  "    + 2996 start  (in dyld) + 6992  [0x10271c4e4]",
  "    +                     1591 __CFRunLoopRun  (in CoreFoundation) + 1128  [0x180421978]",
  "    +                     ! :   433 -[AnimationFrameQueue executeQueue:]  (in SiglaMobile.debug.dylib) + 552  [0x107506500]  AnimationFrameQueue.mm:99",
  "    +                     ! :   767 -[AnimationFrameQueue executeQueue:]  (in SiglaMobile.debug.dylib) + 552  [0x107506500]  AnimationFrameQueue.mm:99",
  "    2996 Thread_71425498: com.apple.uikit.eventfetch-thread",
  "    +   900 -[AnimationFrameQueue executeQueue:]  (in SiglaMobile.debug.dylib) + 552  [0x107506500]",
].join("\n");

test("只累计主线程里的 Reanimated 每帧回调采样", () => {
  assert.deepEqual(mainThreadRafShare(SAMPLE), { total: 2996, raf: 1200, share: 1200 / 2996 });
});

test("主线程标题的另一种写法（DispatchQueue_1: com.apple.main-thread）同样认得", () => {
  const text = SAMPLE.replace(
    "Thread_71425390: Main Thread   DispatchQueue_<multiple>",
    "Thread_71593591   DispatchQueue_1: com.apple.main-thread  (serial)",
  );
  assert.equal(mainThreadRafShare(text).raf, 1200);
});

test("静置无帧循环时占比为 0", () => {
  const idle = SAMPLE.split("\n")
    .filter((line) => !line.includes("AnimationFrameQueue"))
    .join("\n");
  assert.equal(mainThreadRafShare(idle).share, 0);
});

test("找不到主线程直接抛，不当成 0 放过", () => {
  assert.throws(() => mainThreadRafShare("Call graph:\n"), /没找到主线程/);
});
