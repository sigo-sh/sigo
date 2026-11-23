import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setDisplayVerboseErrors } from "@sigla/trade-settings";

import { PresentationErrorText } from "./PresentationErrorText";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
}));

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

// 详情行的 testID 派生自摘要行，本测试统一注入 `error` 前缀。
const SUMMARY_TEST_ID = "error";

function detail(container: TestInstance): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === `${SUMMARY_TEST_ID}-detail`)[0];
}

describe("PresentationErrorText", () => {
  // 每例回到 fresh/reset 默认（OFF）——`displayVerboseErrors` 的默认值就是 false。
  beforeEach(() => {
    act(() => setDisplayVerboseErrors(false));
  });

  async function render(summary: string, cause: unknown) {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <PresentationErrorText summary={summary} cause={cause} testID={SUMMARY_TEST_ID} />,
      );
    });
    return renderer;
  }

  it("Display Verbose Errors 默认 OFF：只渲染稳定摘要，技术原因整个不挂载", async () => {
    const renderer = await render("Couldn’t enable trading", new Error("RPC endpoint unavailable"));

    expect(textContent(renderer.container)).toBe("Couldn’t enable trading");
    expect(detail(renderer.container)).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("切到 ON 后摘要不变、追加命中 allowlist 的技术原因；切回 OFF 详情消失", async () => {
    const renderer = await render("Couldn’t enable trading", new Error("RPC endpoint unavailable"));

    await act(async () => setDisplayVerboseErrors(true));
    const shown = detail(renderer.container);
    expect(shown).toBeDefined();
    expect(shown && textContent(shown)).toBe("RPC endpoint unavailable");
    // 摘要在两种模式下逐字相同——技术原因是追加的次级信息，不替换摘要。
    expect(textContent(renderer.container)).toContain("Couldn’t enable trading");

    await act(async () => setDisplayVerboseErrors(false));
    expect(detail(renderer.container)).toBeUndefined();
    expect(textContent(renderer.container)).toBe("Couldn’t enable trading");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["Authorization: Bearer top-secret-token", "Authorization"],
    ['signedPayload={"action":"withdraw","token":"payload-token"}', "payload-token"],
    ["signature 0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef", "0xdeadbeef"],
    ['requestBody={"privateKey":"wallet-secret","amount":"5"}', "wallet-secret"],
    ['headers={"x-api-key":"header-secret"}', "header-secret"],
  ])("ON 时敏感自由文本不进 UI：%s", async (raw, secretFragment) => {
    const renderer = await render("Deposit failed", new Error(raw));

    await act(async () => setDisplayVerboseErrors(true));
    expect(detail(renderer.container)).toBeUndefined();
    expect(textContent(renderer.container)).toBe("Deposit failed");
    expect(textContent(renderer.container)).not.toContain(secretFragment);

    await act(async () => renderer.unmount());
  });

  it("ON 时 unknown / non-Error 仍只显示稳定摘要，不 stringify 任意对象", async () => {
    const renderer = await render("Deposit failed", { response: { status: 500, body: "secret" } });

    await act(async () => setDisplayVerboseErrors(true));
    expect(detail(renderer.container)).toBeUndefined();
    expect(textContent(renderer.container)).toBe("Deposit failed");
    expect(textContent(renderer.container)).not.toContain("response");

    await act(async () => renderer.unmount());
  });

  it("ON 时 cause 为 null / undefined 也不塌成空——摘要恒非空", async () => {
    const renderer = await render("The funding request could not be completed.", null);

    await act(async () => setDisplayVerboseErrors(true));
    expect(textContent(renderer.container)).toBe("The funding request could not be completed.");
    expect(detail(renderer.container)).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});
