// 新建钱包屏（SIGLA-1483）：生成经账户切换命令；成功即 replace 到备份屏；设备无锁屏 ⇒ 换成「先设锁屏」引导面
// （iOS 模拟器恒视为有密码，无锁屏这条只能在这里与 `@sigla/account` 的命令测试里断言，真机归 SIGLA-1490）。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateLocalWalletOutcome } from "@sigla/account";
import { AccountSwitchError } from "@sigla/account/shell";
import { KeyVaultError } from "@sigla/wallet/testing";

import { CreateWalletScreen } from "./CreateWalletScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  createLocalWallet: vi.fn<() => Promise<CreateLocalWalletOutcome>>(),
  replace: vi.fn(),
  back: vi.fn(),
  dismissAll: vi.fn(),
  returnTo: undefined as string | undefined,
  openSettings: vi.fn(() => Promise.resolve()),
  notify: vi.fn(),
  signIn: vi.fn<(address: string, mode: string) => Promise<void>>(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Linking: { openSettings: state.openSettings },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ replace: state.replace, back: state.back, dismissAll: state.dismissAll }),
  useLocalSearchParams: () => ({ returnTo: state.returnTo }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { createLocalWallet: state.createLocalWallet },
}));
vi.mock("../../platform/users/signInAfterAccountCreation", () => ({
  signInAfterAccountCreation: state.signIn,
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primaryForeground: "primaryForeground" }),
}));
vi.mock("../../ui", async () => ({
  Screen: "Screen",
  useHeaderOverlap: () => 0,
  ...(await vi.importActual("../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
  Button: "Button",
  FormScrollView: "FormScrollView",
  Header: "Header",
  Field: "Field",
}));

const byTestId = (renderer: ReturnType<typeof createRoot>, testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const texts = (renderer: ReturnType<typeof createRoot>) =>
  renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""));

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<CreateWalletScreen />));
  return renderer;
}

async function submit(renderer: ReturnType<typeof createRoot>) {
  await act(async () => byTestId(renderer, "create-wallet-submit")!.props.onPress());
}

describe("CreateWalletScreen", () => {
  beforeEach(() => {
    state.createLocalWallet.mockReset();
    state.replace.mockReset();
    state.back.mockReset();
    state.dismissAll.mockReset();
    state.returnTo = undefined;
    state.openSettings.mockClear();
    state.notify.mockReset();
    state.signIn.mockReset().mockResolvedValue(undefined);
  });

  it("新建成功：先走建号即登录（等一次确认），登录放后台、即进备份屏", async () => {
    const address = "0x00000000000000000000000000000000000000aa";
    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address,
      vaultId: address,
      backupQueued: false,
    });
    const renderer = await render();
    await submit(renderer);
    expect(state.signIn).toHaveBeenCalledExactlyOnceWith(address, "confirm");
    expect(state.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: "/wallet/backup",
      params: { vaultId: address },
    });
  });

  it("不起名直接生成 ⇒ replace 到该钱包的备份屏（返回不回到新建屏）", async () => {
    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address: "0x00000000000000000000000000000000000000aa",
      vaultId: "0x00000000000000000000000000000000000000aa",
      backupQueued: false,
    });
    const renderer = await render();
    // 命名步骤已去掉（ADR-0181）：钱包名 / 账户名都由命令自动起
    expect(byTestId(renderer, "create-wallet-name")).toBeUndefined();
    await submit(renderer);

    expect(state.createLocalWallet).toHaveBeenCalledExactlyOnceWith();
    expect(state.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: "/wallet/backup",
      params: { vaultId: "0x00000000000000000000000000000000000000aa" },
    });
  });

  it("iCloud 备份开关开着（秘密已静默排进上传队列）⇒ 不进备份选择，收起整条流程", async () => {
    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address: "0x00000000000000000000000000000000000000aa",
      vaultId: "0x00000000000000000000000000000000000000aa",
      backupQueued: true,
    });
    const renderer = await render();
    await submit(renderer);

    expect(state.replace).not.toHaveBeenCalled();
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
    expect(state.back).not.toHaveBeenCalled();
  });

  it("returnTo=previous 且已静默排队 ⇒ back，不收起整条流程", async () => {
    state.returnTo = "previous";
    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address: "0x00000000000000000000000000000000000000aa",
      vaultId: "0x00000000000000000000000000000000000000aa",
      backupQueued: true,
    });
    const renderer = await render();
    await submit(renderer);
    expect(state.back).toHaveBeenCalledTimes(1);
    expect(state.dismissAll).not.toHaveBeenCalled();
  });

  it("需进备份屏时把 returnTo 透传给备份路由", async () => {
    state.returnTo = "previous";
    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address: "0x00000000000000000000000000000000000000aa",
      vaultId: "0x00000000000000000000000000000000000000aa",
      backupQueued: false,
    });
    const renderer = await render();
    await submit(renderer);
    expect(state.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: "/wallet/backup",
      params: {
        vaultId: "0x00000000000000000000000000000000000000aa",
        returnTo: "previous",
      },
    });
  });

  it("设备没有锁屏密码 ⇒ 不进备份，换成「先设锁屏」引导：可开设置、可重试", async () => {
    state.createLocalWallet.mockResolvedValue({ outcome: "rejected", reason: "deviceNotSecure" });
    const renderer = await render();
    await submit(renderer);

    expect(state.replace).not.toHaveBeenCalled();
    expect(byTestId(renderer, "create-wallet-device-not-secure")).toBeDefined();
    expect(texts(renderer)).toContain("Set a screen lock first");
    await act(async () => byTestId(renderer, "create-wallet-open-settings")!.props.onPress());
    expect(state.openSettings).toHaveBeenCalledTimes(1);

    state.createLocalWallet.mockResolvedValue({
      outcome: "added",
      address: "0x00000000000000000000000000000000000000bb",
      vaultId: "0x00000000000000000000000000000000000000bb",
      backupQueued: false,
    });
    await act(async () => byTestId(renderer, "create-wallet-retry")!.props.onPress());
    expect(state.createLocalWallet).toHaveBeenCalledTimes(2);
    expect(state.replace).toHaveBeenCalledTimes(1);
  });

  it("无硬件级密钥保护 ⇒ 说明本机建不了，不给「开设置」", async () => {
    state.createLocalWallet.mockResolvedValue({
      outcome: "rejected",
      reason: "securityLevelRefused",
    });
    const renderer = await render();
    await submit(renderer);

    expect(texts(renderer)).toContain("This device can’t protect a wallet");
    expect(byTestId(renderer, "create-wallet-open-settings")).toBeUndefined();
  });

  it("满额 ⇒ 留在本屏说明上限", async () => {
    state.createLocalWallet.mockResolvedValue({ outcome: "limitReached" });
    const renderer = await render();
    await submit(renderer);

    expect(byTestId(renderer, "create-wallet-limit")).toBeDefined();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("用户在系统认证面取消 ⇒ 静默；金库其它失败 ⇒ 报错；前置闸拒绝 ⇒ 走切换命令的统一报错", async () => {
    const renderer = await render();

    state.createLocalWallet.mockRejectedValue(
      new KeyVaultError("ERR_VAULT_USER_CANCELED", "user canceled authentication"),
    );
    await submit(renderer);
    expect(byTestId(renderer, "create-wallet-error")).toBeUndefined();

    state.createLocalWallet.mockRejectedValue(new KeyVaultError("ERR_VAULT_STORAGE", "keychain"));
    await submit(renderer);
    expect(byTestId(renderer, "create-wallet-error")).toBeDefined();

    state.createLocalWallet.mockRejectedValue(new AccountSwitchError("writeInFlight"));
    await submit(renderer);
    expect(state.notify).toHaveBeenCalledWith(
      "An order or other action is still being submitted. Switch accounts once it finishes.",
      "error",
      { whileSheetOpen: "show" },
    );
  });
});
