// 导入钱包屏（SIGLA-1485）：秘密只在原生输入 view 里，屏只收两个布尔、只把一次性句柄交给账户切换命令；
// 导入私钥 ⇒ replace 到备份屏，导入助记词 ⇒ 收起整条流程（SIGLA-1567）；地址已在列表 ⇒ 提示后离开；无锁屏 ⇒ 引导面。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImportLocalWalletOutcome } from "@sigla/account";
import { KeyVaultError } from "@sigla/wallet/testing";

import { ImportWalletScreen } from "./ImportWalletScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  kind: "mnemonic" as string | undefined,
  returnTo: undefined as string | undefined,
  importLocalWallet:
    vi.fn<
      (input: {
        kind: string;
        handle: string;
        walletName?: string;
      }) => Promise<ImportLocalWalletOutcome>
    >(),
  stage: vi.fn<() => Promise<string>>(),
  replace: vi.fn(),
  back: vi.fn(),
  dismissAll: vi.fn(),
  notify: vi.fn(),
  signIn: vi.fn<(address: string, mode: string) => Promise<void>>(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Linking: { openSettings: vi.fn() },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ replace: state.replace, back: state.back, dismissAll: state.dismissAll }),
  useLocalSearchParams: () => ({ kind: state.kind, returnTo: state.returnTo }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../modules/sigla-key-vault/src", () => ({
  SecretInputView: ({
    ref,
    ...props
  }: { ref?: { current: unknown } } & Record<string, unknown>) => {
    if (ref) ref.current = { stage: state.stage, clear: vi.fn() };
    return createElement("SecretInputView", props);
  },
}));
vi.mock("../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { importLocalWallet: state.importLocalWallet },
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
  Segmented: "Segmented",
}));

const VAULT = "0x00000000000000000000000000000000000000aa";

const byTestId = (renderer: ReturnType<typeof createRoot>, testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const texts = (renderer: ReturnType<typeof createRoot>) =>
  renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""));

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<ImportWalletScreen />));
  return renderer;
}

async function typeValid(renderer: ReturnType<typeof createRoot>) {
  await act(async () =>
    byTestId(renderer, "import-wallet-secret")!.props.onInputState({
      nativeEvent: { empty: false, valid: true },
    }),
  );
}

async function submit(renderer: ReturnType<typeof createRoot>) {
  await act(async () => byTestId(renderer, "import-wallet-submit")!.props.onPress());
}

async function switchKind(renderer: ReturnType<typeof createRoot>, kind: string) {
  await act(async () => byTestId(renderer, "import-wallet-kind")!.props.onChange(kind));
}

describe("ImportWalletScreen", () => {
  beforeEach(() => {
    state.kind = "mnemonic";
    state.returnTo = undefined;
    state.importLocalWallet.mockReset();
    state.stage.mockReset().mockResolvedValue("handle-1");
    state.replace.mockReset();
    state.back.mockReset();
    state.dismissAll.mockReset();
    state.notify.mockReset();
    state.signIn.mockReset().mockResolvedValue(undefined);
  });

  it.each([false, true])(
    "导入成功：先走建号即登录（一次确认），备份要求 %s 照旧决定去向",
    async (backupRequired) => {
      state.kind = backupRequired ? "privateKey" : "mnemonic";
      state.importLocalWallet.mockResolvedValue({
        outcome: "added",
        address: VAULT,
        vaultId: VAULT,
        backupRequired,
      });
      const renderer = await render();
      await typeValid(renderer);
      await submit(renderer);
      expect(state.signIn).toHaveBeenCalledExactlyOnceWith(VAULT, "confirm");
      if (backupRequired)
        expect(state.replace).toHaveBeenCalledExactlyOnceWith({
          pathname: "/wallet/backup",
          params: { vaultId: VAULT },
        });
      else expect(state.dismissAll).toHaveBeenCalledTimes(1);
    },
  );

  it("导入到已在列表的账户：不是新号，不触发建号登录", async () => {
    state.importLocalWallet.mockResolvedValue({ outcome: "existing", address: VAULT });
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);
    expect(state.signIn).not.toHaveBeenCalled();
  });

  it("格式未合法前不可提交；输入框之外拿不到秘密，只把一次性句柄交给命令", async () => {
    state.importLocalWallet.mockResolvedValue({
      outcome: "added",
      address: VAULT,
      vaultId: VAULT,
      backupRequired: false,
    });
    const renderer = await render();
    expect(byTestId(renderer, "import-wallet-submit")!.props.disabled).toBe(true);
    await act(async () =>
      byTestId(renderer, "import-wallet-secret")!.props.onInputState({
        nativeEvent: { empty: false, valid: false },
      }),
    );
    expect(byTestId(renderer, "import-wallet-invalid")).toBeDefined();

    await typeValid(renderer);
    await submit(renderer);

    expect(byTestId(renderer, "import-wallet-secret")!.props.kind).toBe("mnemonic");
    expect(state.importLocalWallet).toHaveBeenCalledWith({
      kind: "mnemonic",
      handle: "handle-1",
    });
    // 助记词导入 = 视为已手抄：收起整条流程，不进备份屏。
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
    expect(state.back).not.toHaveBeenCalled();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("助记词导入可填钱包名（≤24）；导入私钥没有钱包名入口也不传", async () => {
    state.importLocalWallet.mockResolvedValue({
      outcome: "added",
      address: VAULT,
      vaultId: VAULT,
      backupRequired: false,
    });
    const renderer = await render();
    expect(byTestId(renderer, "import-wallet-name")!.props.maxLength).toBe(24);
    await act(async () => byTestId(renderer, "import-wallet-name")!.props.onChangeText("Savings"));
    await typeValid(renderer);
    await submit(renderer);
    expect(state.importLocalWallet).toHaveBeenCalledWith({
      kind: "mnemonic",
      handle: "handle-1",
      walletName: "Savings",
    });

    state.kind = "privateKey";
    const privateKey = await render();
    expect(byTestId(privateKey, "import-wallet-name")).toBeUndefined();
  });

  it("导入私钥 ⇒ replace 到该钱包的备份屏（资金入口硬门）", async () => {
    state.kind = "privateKey";
    state.importLocalWallet.mockResolvedValue({
      outcome: "added",
      address: VAULT,
      vaultId: VAULT,
      backupRequired: true,
    });
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);

    expect(state.importLocalWallet).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "privateKey", handle: "handle-1" }),
    );
    expect(state.replace).toHaveBeenCalledWith({
      pathname: "/wallet/backup",
      params: { vaultId: VAULT },
    });
  });

  it("地址已在列表 ⇒ 提示「已在列表」并 收起整条流程", async () => {
    state.importLocalWallet.mockResolvedValue({ outcome: "existing", address: VAULT });
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);

    expect(state.notify).toHaveBeenCalledWith(
      "This account is already on this device. Switched to it.",
      "info",
    );
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
  });

  it("returnTo=previous ⇒ 助记词导入成功后 back", async () => {
    state.returnTo = "previous";
    state.importLocalWallet.mockResolvedValue({
      outcome: "added",
      address: VAULT,
      vaultId: VAULT,
      backupRequired: false,
    });
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);
    expect(state.back).toHaveBeenCalledTimes(1);
    expect(state.dismissAll).not.toHaveBeenCalled();
  });

  it("无锁屏 ⇒ 换成引导面", async () => {
    state.importLocalWallet.mockResolvedValue({ outcome: "rejected", reason: "deviceNotSecure" });
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);

    expect(byTestId(renderer, "create-wallet-device-not-secure")).toBeDefined();
  });

  it("用户取消系统认证 ⇒ 不报错；其余金库失败 ⇒ 提示重新输入", async () => {
    state.importLocalWallet.mockRejectedValueOnce(
      new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"),
    );
    const renderer = await render();
    await typeValid(renderer);
    await submit(renderer);
    expect(byTestId(renderer, "import-wallet-error")).toBeUndefined();

    state.importLocalWallet.mockRejectedValueOnce(new KeyVaultError("ERR_VAULT_STORAGE", "io"));
    await submit(renderer);
    expect(texts(renderer)).toContain("Couldn’t import the wallet. Enter it again and retry.");
  });

  it("无参数进入 ⇒ 分段停在助记词，原生输入为助记词 kind", async () => {
    state.kind = undefined;
    const renderer = await render();
    expect(byTestId(renderer, "import-wallet-kind")!.props.value).toBe("mnemonic");
    expect(byTestId(renderer, "import-wallet-secret")!.props.kind).toBe("mnemonic");
  });

  it("带 kind 参数进入 ⇒ 分段停在对应段", async () => {
    state.kind = "privateKey";
    const privateKey = await render();
    expect(byTestId(privateKey, "import-wallet-kind")!.props.value).toBe("privateKey");
    expect(byTestId(privateKey, "import-wallet-secret")!.props.kind).toBe("privateKey");

    state.kind = "mnemonic";
    const mnemonic = await render();
    expect(byTestId(mnemonic, "import-wallet-kind")!.props.value).toBe("mnemonic");
  });

  it("切段 ⇒ 原生输入 kind 随之变，已输入状态复位（不可提交）；切回同理", async () => {
    const renderer = await render();
    await typeValid(renderer);
    expect(byTestId(renderer, "import-wallet-submit")!.props.disabled).toBe(false);

    await switchKind(renderer, "privateKey");
    expect(byTestId(renderer, "import-wallet-kind")!.props.value).toBe("privateKey");
    expect(byTestId(renderer, "import-wallet-secret")!.props.kind).toBe("privateKey");
    expect(byTestId(renderer, "import-wallet-submit")!.props.disabled).toBe(true);

    await typeValid(renderer);
    await submit(renderer);
    expect(state.importLocalWallet).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "mnemonic" }),
    );

    await switchKind(renderer, "mnemonic");
    expect(byTestId(renderer, "import-wallet-secret")!.props.kind).toBe("mnemonic");
    expect(byTestId(renderer, "import-wallet-submit")!.props.disabled).toBe(true);
  });
});
