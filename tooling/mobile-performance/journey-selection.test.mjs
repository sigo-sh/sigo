import assert from "node:assert/strict";
import test from "node:test";

import { selectJourney } from "./journey-selection.mjs";

test("默认继续选择 SIGLA-571 共享 journey", () => {
  assert.deepEqual(selectJourney([]), { journey: "journey", scenario: "default" });
});

test("SIGLA-580 必须显式选择专用 journey", () => {
  assert.deepEqual(selectJourney(["--scenario=sigla-580"]), {
    journey: "sigla-580-journey",
    scenario: "sigla-580",
  });
});

test("拒绝静默回退未知场景", () => {
  assert.throws(() => selectJourney(["--scenario=unknown"]), /未知交互场景/);
});
