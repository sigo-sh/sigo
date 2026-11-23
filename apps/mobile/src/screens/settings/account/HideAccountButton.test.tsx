// 账户详情「Hide account」（SIGLA-1547 / ADR-0182 决策 4）：原位确认 / 过隐藏闸 / 最后一个可见账户不可隐藏 / 失败反馈。
// 隐藏规则本身（落位、上限、索引不回填）在 `@sigla/account` 整机测试里；这里只验本组件怎么调切换命令、怎么呈现。
// 详情屏里的接线（哪些来源出入口）见 AccountDetailScreen.test。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import { AccountSwitchError } from "@sigla/account/testing";
import type { Address } from "@sigla/shared-kernel";

import { HideAccountButton } from "./HideAccountButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const VAULT = "0x00000000000000000000000000000000000000aa" as Address;
const ACTIVE = "0x0000000000000000000000000000000000000001" as Address;
const OTHER = "0x0000000000000000000000000000000000000002" as Address;

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  accounts: [] as unknown[],
  hide: vi.fn<(address: string, options?: unknown) => Promise<void>>(),
  hideGate: { kind: "open" } as { kind: string; chaseCount?: number },
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: mocks.back }) }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: mocks.accounts, activeAddress: ACTIVE }),
}));
vi.mock("../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { hide: mocks.hide },
  useAccountHideGate: () => mocks.hideGate,
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../ui", () => ({
  Button: (props: Record<string, unknown>) => createElement("Button", props),
}));

function account(address: Address, source: SavedAccount["source"], hidden = false): SavedAccount {
  return { address, source, nickname: undefined, addedAt: 1, lastUsedAt: 1, hidden };
}

const derived = (address: Address, index: number, hidden = false) =>
  account(address, { kind: "localSeed", vaultId: VAULT, index }, hidden);

async function render(target: SavedAccount | undefined): Promise<TestInstance> {
  const renderer = createRoot();
  await act(async () => renderer.render(<HideAccountButton account={target} />));
  return renderer.container;
}

const byId = (container: TestInstance, testID: string): TestInstance | undefined =>
  container.queryAll((element) => element.props.testID === testID)[0];

async function press(container: TestInstance, testID: string) {
  const node = byId(container, testID);
  if (node === undefined) throw new Error(`missing ${testID}`);
  await act(async () => (node.props.onPress as () => void)());
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.accounts = [derived(ACTIVE, 0), derived(OTHER, 1)];
  mocks.hideGate = { kind: "open" };
  mocks.hide.mockResolvedValue(undefined);
});

describe("HideAccountButton", () => {
  it("只给可见的派生账户：导入私钥 / 已隐藏 / 未知都不渲染", async () => {
    expect(byId(await render(derived(ACTIVE, 0)), "account-detail-hide")).toBeDefined();
    for (const target of [
      account(ACTIVE, { kind: "importedKey", vaultId: VAULT }),
      derived(OTHER, 1, true),
      undefined,
    ]) {
      expect(byId(await render(target), "account-detail-hide")).toBeUndefined();
    }
  });

  it("点 Hide account ⇒ 原位展开确认（标题 + 说明）；取消收起、什么都不动", async () => {
    const onConfirmOpen = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <HideAccountButton account={derived(ACTIVE, 0)} onConfirmOpen={onConfirmOpen} />,
      ),
    );
    const container = renderer.container;
    await press(container, "account-detail-hide");

    const confirm = byId(container, "account-detail-hide-confirm");
    const texts = confirm
      ?.queryAll((element) => element.type === "Text")
      .map((element: TestInstance) => element.children.join(""));
    expect(texts?.[0]).toBe("Hide account?");
    expect(texts?.[1]).toContain("unhide it anytime in Backup & recovery");
    // 确认面布局完成才滚进可视区（test-renderer 要手触发 onLayout）
    await act(async () => confirm?.props.onLayout?.());
    expect(onConfirmOpen).toHaveBeenCalled();

    await press(container, "account-detail-hide-cancel");
    expect(byId(container, "account-detail-hide-confirm")).toBeUndefined();
    expect(mocks.hide).not.toHaveBeenCalled();
  });

  it("确认 Hide ⇒ 经切换命令隐藏该账户，落定后退回", async () => {
    const container = await render(derived(OTHER, 1));
    await press(container, "account-detail-hide");
    await press(container, "account-detail-hide-submit");

    expect(mocks.hide).toHaveBeenCalledWith(OTHER, { stopChaseSessions: false });
    expect(mocks.back).toHaveBeenCalledTimes(1);
  });

  it("最后一个可见账户（其余都已隐藏）⇒ 入口禁用并提示先添加另一个账户", async () => {
    mocks.accounts = [derived(ACTIVE, 0), derived(OTHER, 1, true)];
    const container = await render(derived(ACTIVE, 0));

    expect(byId(container, "account-detail-hide")?.props.disabled).toBe(true);
    expect(byId(container, "account-detail-hide-last")).toBeDefined();
  });

  it("有在途写动作（隐藏活跃账户）⇒ 确认键置灰并说明原因", async () => {
    mocks.hideGate = { kind: "blocked" };
    const container = await render(derived(ACTIVE, 0));
    await press(container, "account-detail-hide");

    expect(byId(container, "account-detail-hide-submit")?.props.disabled).toBe(true);
    expect(byId(container, "account-detail-hide-blocked")).toBeDefined();
  });

  it("本机有活跃 Chase ⇒ 说明将一并停止，确认即带 stopChaseSessions 隐藏", async () => {
    mocks.hideGate = { kind: "confirmStopChase", chaseCount: 2 };
    const container = await render(derived(ACTIVE, 0));
    await press(container, "account-detail-hide");

    expect(byId(container, "account-detail-hide-chase-notice")).toBeDefined();
    await press(container, "account-detail-hide-submit");
    expect(mocks.hide).toHaveBeenCalledWith(ACTIVE, { stopChaseSessions: true });
  });

  it("隐藏被拒 ⇒ 报原因、收起确认、不退回；最后一个可见账户的并发拒绝说清原因", async () => {
    mocks.hide.mockRejectedValueOnce(new Error("boom"));
    const container = await render(derived(ACTIVE, 0));
    await press(container, "account-detail-hide");
    await press(container, "account-detail-hide-submit");

    expect(mocks.notify).toHaveBeenCalledWith("Couldn’t hide this account. Try again.", "error");
    expect(mocks.back).not.toHaveBeenCalled();
    expect(byId(container, "account-detail-hide-confirm")).toBeUndefined();

    mocks.hide.mockRejectedValueOnce(new AccountSwitchError("lastVisibleAccount"));
    await press(container, "account-detail-hide");
    await press(container, "account-detail-hide-submit");
    expect(mocks.notify).toHaveBeenLastCalledWith("Add another account first.", "error");
  });
});
