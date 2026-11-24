import assert from "node:assert/strict";
import { test } from "node:test";

import { toneClass } from "./toneClass.ts";

test("tone 映射到通用状态色", () => {
  assert.equal(toneClass("success"), "text-success");
  assert.equal(toneClass("warning"), "text-warning");
  assert.equal(toneClass("info"), "text-info");
  assert.equal(toneClass("destructive"), "text-destructive");
  assert.equal(toneClass("neutral"), "text-text-3");
});

test("不传 tone 用主文字色", () => {
  assert.equal(toneClass(undefined), "text-foreground");
});
