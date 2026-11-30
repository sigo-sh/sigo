import type { TerminalDirectory } from "@sigo/terminals/contract";
import { describe, expect, test } from "vitest";

import { defaultSpaceSelection, resolveSpaceSelection } from "./space-selection.ts";

// 地址里的空间按目录和布局解析：期望值按 SIGO-123 review 的规则手写（无效时侧栏和主区一起回到第一个空间）。

const directory = {
  environmentId: "env",
  name: "这台电脑",
  cores: [{ coreId: "core-a" }, { coreId: "core-b" }],
} as unknown as TerminalDirectory;

const beta = { coreId: "core-b", spaceId: "sp-beta" };

describe("defaultSpaceSelection", () => {
  test("默认 Space 取第一个 core 在归组后顺序里的第一行", () => {
    // 归组把关联工作树 Space 挪到主检出 Space 后面：默认项必须是侧栏第一行，而不是文档原始顺序的第一个。
    expect(
      defaultSpaceSelection(
        [
          { coreId: "core-a", spaceId: "sp-main" },
          { coreId: "core-a", spaceId: "sp-worktree" },
          { coreId: "core-b", spaceId: "sp-beta" },
        ],
        "core-a",
      ),
    ).toEqual({ coreId: "core-a", spaceId: "sp-main" });
    expect(
      defaultSpaceSelection([{ coreId: "core-b", spaceId: "sp-beta" }], "core-a"),
    ).toBeUndefined();
    expect(defaultSpaceSelection([], undefined)).toBeUndefined();
  });
});

describe("resolveSpaceSelection", () => {
  test("没选空间时没有选中，也不算无效", () => {
    expect(resolveSpaceSelection(undefined, directory, ["sp-beta"])).toEqual({
      space: undefined,
      invalid: false,
    });
  });

  test("目录或布局还没读到时保留地址里的选择", () => {
    expect(resolveSpaceSelection(beta, undefined, undefined)).toEqual({
      space: beta,
      invalid: false,
    });
    expect(resolveSpaceSelection(beta, directory, undefined)).toEqual({
      space: beta,
      invalid: false,
    });
  });

  test("core 和空间都在：就是这个空间", () => {
    expect(resolveSpaceSelection(beta, directory, ["sp-alpha", "sp-beta"])).toEqual({
      space: beta,
      invalid: false,
    });
  });

  test("core 不在这台电脑的目录里：无效，按没选处理", () => {
    expect(
      resolveSpaceSelection({ coreId: "core-gone", spaceId: "sp-beta" }, directory, undefined),
    ).toEqual({ space: undefined, invalid: true });
  });

  test("空间不在那个 core 的布局里：无效，按没选处理", () => {
    expect(resolveSpaceSelection(beta, directory, ["sp-alpha"])).toEqual({
      space: undefined,
      invalid: true,
    });
  });
});
