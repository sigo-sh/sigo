import { expect, it } from "vitest";

import { SceneImages } from "./scene-images.ts";

it("回收全部视图后两个初始空集合不能抹掉已见静态图；连续流可确认真正的删除", () => {
  const images = new SceneImages();
  const first = images.subscribe("t1");
  first.placements([7]);
  const left = images.subscribe("t1");
  const right = images.subscribe("t1");
  left.placements([]);
  right.placements([]);
  expect(left.complete()).toBe(false);
  expect(right.complete()).toBe(false);
  left.placements([7]);
  expect(left.complete()).toBe(true);
  left.snapshot();
  left.placements([]);
  expect(left.complete()).toBe(false);
  right.placements([7]);
  right.placements([]);
  expect(right.complete()).toBe(true);
  expect(left.complete()).toBe(true);
});
