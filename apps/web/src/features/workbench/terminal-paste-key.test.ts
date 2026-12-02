import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import { desktopTerminalPasteRoute } from "./terminal-paste-key.ts";

const directory = terminalDirectorySchema.parse({
  environmentId: "computer",
  cores: [
    { coreId: "direct", terminals: [] },
    {
      coreId: "machine",
      terminals: [],
      machine: {
        id: "machine",
        name: "remote",
        state: "connected",
        since: null,
        why: null,
        host: null,
        version: null,
      },
    },
  ],
});

test.each([
  ["macos", true, "direct", "t7", "terminal-key"],
  ["linux", true, "direct", "t7", "terminal-key"],
  ["windows", true, "direct", "t7", "system-paste"],
  ["macos", false, "direct", "t7", "cross-machine"],
  ["linux", true, "machine", "t7", "cross-machine"],
  ["macos", true, "direct", "remote/t7", "cross-machine"],
  ["macos", true, "missing", "t7", undefined],
] as const)("%s %s %s/%s 的 Ctrl+V 交给 %s", (platform, local, coreId, address, expected) => {
  expect(
    desktopTerminalPasteRoute(
      platform,
      local,
      { environmentId: "computer", coreId, address },
      directory,
    ),
  ).toBe(expected);
});

test("另一台电脑目录里的同名 core 不能将 Ctrl+V 交给终端", () => {
  expect(
    desktopTerminalPasteRoute(
      "macos",
      true,
      { environmentId: "another-computer", coreId: "direct", address: "t7" },
      directory,
    ),
  ).toBeUndefined();
});
