import { expect, test } from "vitest";

import { resolveSpaceCore, spaceTargetCore } from "./space-target.ts";

// SIGO-195 review A2：侧栏组头、⌘K 和工作树入口共用落点规则。
// 焦点终端 core → 选中 Space core → 这台电脑的第一个 core；别的电脑上的焦点/选中都不算。

const cores = [{ coreId: "local" }, { coreId: "machine" }];

test("焦点终端优先，其次是选中 Space，最后退回第一个 core", () => {
  expect(resolveSpaceCore({ cores, focusedCoreId: "machine", selectedCoreId: "local" })).toBe(
    "machine",
  );
  expect(resolveSpaceCore({ cores, selectedCoreId: "machine" })).toBe("machine");
  expect(resolveSpaceCore({ cores })).toBe("local");
});

test("焦点或选中项不属于这台电脑时忽略", () => {
  expect(resolveSpaceCore({ cores, focusedCoreId: "other" })).toBe("local");
  expect(resolveSpaceCore({ cores, focusedCoreId: "other", selectedCoreId: "machine" })).toBe(
    "machine",
  );
  expect(
    spaceTargetCore({ directory: undefined, focus: { environmentId: "a", coreId: "x" } }),
  ).toBe(undefined);
  expect(
    spaceTargetCore({
      directory: { environmentId: "env-a", cores },
      focus: { environmentId: "env-b", coreId: "machine" },
      selected: { environmentId: "env-b", coreId: "machine" },
    }),
  ).toBe("local");
});
