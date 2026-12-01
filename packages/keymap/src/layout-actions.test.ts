import { expect, test } from "vitest";

import { desktopShortcutCommandSchema } from "./desktop-contract.ts";

test("桌面宿主可经公共命令契约发出新建 Space 动作", () => {
  expect(
    desktopShortcutCommandSchema.safeParse({
      document: "d8e192f5-2be5-4ce9-b058-a17be7c5e915",
      generation: 1,
      request: 1,
      action: "new-space",
    }).success,
  ).toBe(true);
});
