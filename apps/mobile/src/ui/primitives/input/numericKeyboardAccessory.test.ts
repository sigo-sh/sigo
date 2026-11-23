import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { useNumericDoneLabel } from "./numericKeyboardAccessory";

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Args = Parameters<typeof useNumericDoneLabel>;

/** 渲染 hook 一次并取回返回值——本 hook 无内部状态，单次求值即够。 */
async function labelFor(...args: Args): Promise<string | undefined> {
  let value: string | undefined;
  const Probe = () => {
    value = useNumericDoneLabel(...args);
    return null;
  };
  const renderer = createRoot();
  await act(async () => renderer.render(createElement(Probe)));
  await act(async () => renderer.unmount());
  return value;
}

describe("useNumericDoneLabel", () => {
  it.each(["decimal", "numeric"] as const)(
    "inputMode=%s 命中数字键盘，给出「完成」文案",
    async (inputMode) => {
      expect(await labelFor(inputMode, undefined)).toBe("Done");
    },
  );

  it.each(["numeric", "number-pad", "decimal-pad", "phone-pad"] as const)(
    "keyboardType=%s 命中数字键盘，给出「完成」文案",
    async (keyboardType) => {
      expect(await labelFor(undefined, keyboardType)).toBe("Done");
    },
  );

  it("非数字输入（邮箱 / 默认键盘）不出条", async () => {
    expect(await labelFor("email", "email-address")).toBeUndefined();
  });

  it("两者都未传时不出条", async () => {
    expect(await labelFor(undefined, undefined)).toBeUndefined();
  });
});
