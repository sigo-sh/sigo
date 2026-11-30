import { expect, it } from "vitest";

import { SpaceSwitch } from "./space-switch.ts";

it("替换准备中的目标后，迟到的绘制回执不能改变当前 Space", () => {
  const handoff = new SpaceSwitch();
  const first = handoff.request("A", "B");
  const last = handoff.request("A", "C");
  expect(handoff.publish(first)).toBe(false);
  expect(handoff.snapshot().displayed).toBe("A");
  expect(handoff.publish(last)).toBe(true);
  expect(handoff.snapshot().displayed).toBe("C");
});
