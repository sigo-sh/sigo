// SIGLA-1494 / SIGLA-1512：Security & privacy 的密钥保护级别只读行——四档 × 平台的文案映射。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { KeyProtectionRow } from "./KeyProtectionRow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  os: "ios" as "ios" | "android",
  level: undefined as "strongBox" | "tee" | "software" | "softwareRefused" | undefined,
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.os;
    },
  },
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
// 真 `useVaultSecurityLevel`（react-query 读一次）：壳金库单例换成按 `mocks.level` 作答的替身，未设级别 = 读回之前。
vi.mock("../../platform/key-vault/keyVault", () => ({
  keyVault: {
    securityLevel: () =>
      mocks.level === undefined
        ? new Promise<never>(() => undefined)
        : Promise.resolve(mocks.level),
  },
}));
vi.mock("../../ui", () => ({
  SettingsRow: (props: { testID: string }) => createElement("SettingsRow", props),
}));

async function renderRow(): Promise<{ value: unknown; sub: unknown }> {
  const renderer = createRoot();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    renderer.render(
      <QueryClientProvider client={client}>
        <KeyProtectionRow />
      </QueryClientProvider>,
    );
  });
  // react-query 经 notifyManager（setTimeout 0）把查询结果推回组件：等一拍再读。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const row = (renderer.container as TestInstance).queryAll((e) => e.type === "SettingsRow")[0];
  if (row === undefined) throw new Error("row not rendered");
  return { value: row.props.value, sub: row.props.sub };
}

describe("KeyProtectionRow", () => {
  beforeEach(() => {
    mocks.os = "ios";
    mocks.level = undefined;
  });

  it("读回之前占位，不猜级别", async () => {
    expect(await renderRow()).toEqual({ value: "—", sub: undefined });
  });

  it("iOS 的 tee 显示为 Secure Enclave", async () => {
    mocks.level = "tee";
    expect((await renderRow()).value).toBe("Secure Enclave");
  });

  it("Android 分 StrongBox / TEE", async () => {
    mocks.os = "android";
    mocks.level = "strongBox";
    expect((await renderRow()).value).toBe("StrongBox");
    mocks.level = "tee";
    expect((await renderRow()).value).toBe("TEE");
  });

  it("software（软件级 keystore / Debug 模拟器豁免）显示为软件级保护，不写不可用", async () => {
    mocks.os = "android";
    mocks.level = "software";
    expect(await renderRow()).toEqual({
      value: "Software",
      sub: "Keys use software-level protection without hardware sealing",
    });
  });

  it("softwareRefused 才说明本机不支持本地钱包", async () => {
    mocks.level = "softwareRefused";
    expect(await renderRow()).toEqual({
      value: "Not supported",
      sub: "This device has no hardware key protection, so on-device wallets are unavailable",
    });
  });
});
