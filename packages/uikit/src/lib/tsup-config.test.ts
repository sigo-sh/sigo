// @vitest-environment node

import { describe, expect, it } from "vitest";

import { buildEntry, isProductionEntryFile } from "../../tsup.config";

const NON_PRODUCTION_SOURCE_PATTERN =
  /\.(?:bench(?:mark)?|e2e|fixtures?|mocks?|spec|stories?|test)\.tsx?$|\.d\.ts$/;

describe("uikit build entries", () => {
  it.each([
    "component.test.tsx",
    "component.integration.test.ts",
    "component.spec.tsx",
    "component.stories.tsx",
    "component.fixture.tsx",
    "component.mock.ts",
    "component.bench.ts",
    "component.e2e.tsx",
    "component.d.ts",
  ])("排除非生产文件 %s", (file) => {
    expect(isProductionEntryFile(file)).toBe(false);
  });

  it.each(["component.ts", "component.tsx"])("保留生产源文件 %s", (file) => {
    expect(isProductionEntryFile(file)).toBe(true);
  });

  it("不把测试及其他非生产 TypeScript 文件收为发布入口", () => {
    const nonProductionEntries = Object.entries(buildEntry()).filter(([, source]) =>
      NON_PRODUCTION_SOURCE_PATTERN.test(source),
    );

    expect(nonProductionEntries).toEqual([]);
  });
});
