// 备份密码三条流程（SIGLA-1552 · ADR-0183 决策 5）：验证 / 修改 / 忘记密码重置的入口与用户可见行为——句柄交给命令、成功出
// 完成页、失败就地提示（错误密码与篡改同一句）、认证取消不报错、「Forgot password?」换到重置页、重置前数出会删掉几项并要勾选知情。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CloudBackupListing, LocalWallet } from "@sigla/wallet";
import { KeyVaultError } from "@sigla/wallet/testing";

import { ChangeBackupPasswordScreen } from "./ChangeBackupPasswordScreen";
import { ResetBackupPasswordScreen } from "./ResetBackupPasswordScreen";
import { VerifyBackupPasswordScreen } from "./VerifyBackupPasswordScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const LOCAL = "0x00000000000000000000000000000000000000aa";
const ELSEWHERE = "0x00000000000000000000000000000000000000cc";

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  change: vi.fn(),
  reset: vi.fn(),
  /** 按输入框 testID 交出的句柄。 */
  stage: vi.fn((testID: string) => Promise.resolve(`handle:${testID}`)),
  back: vi.fn(),
  replace: vi.fn(),
  invalidate: vi.fn(() => Promise.resolve()),
  listing: undefined as unknown,
  wallets: undefined as readonly LocalWallet[] | undefined,
  snapshot: { accountOf: () => undefined },
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ back: state.back, replace: state.replace, push: vi.fn() }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: (props: Record<string, unknown>) => createElement("Trans", props),
  };
});
vi.mock("../../../../modules/sigla-key-vault/src", () => ({
  passwordInputHeight: () => 100,
  PasswordInputView: ({
    ref,
    ...props
  }: { ref?: { current: unknown }; testID: string } & Record<string, unknown>) => {
    if (ref) ref.current = { stage: () => state.stage(props.testID) };
    return createElement("PasswordInputView", props);
  },
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({
    accounts: [],
    activeAddress: undefined,
  }),
}));
vi.mock("../../../platform/key-vault/cloudBackupQueries", () => ({
  cloudBackupQueryKeys: { listing: ["listing"], plan: ["plan"] },
  useCloudBackupListing: () => ({ data: state.listing }),
  useCloudProviderLabel: () => "iCloud",
}));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  localWalletCommands: {
    verifyBackupPassword: state.verify,
    changeBackupPassword: state.change,
    resetBackupPassword: state.reset,
  },
  useLocalWallets: () => state.wallets,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primaryForeground: "primaryForeground", primary: "primary" }),
}));
vi.mock("../../../ui", async () => ({
  Screen: "Screen",
  ...(await vi.importActual("../../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../../ui/primitives/icon-hero/IconHero")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  Button: "Button",
  Checkbox: "Checkbox",
  FormScrollView: "FormScrollView",
  Header: "Header",
}));
vi.mock("../PasswordStrength", () => ({ PasswordStrength: "PasswordStrength" }));
vi.mock("../backupAccounts", () => ({ backupAccountsSnapshot: () => state.snapshot }));

type Renderer = ReturnType<typeof createRoot>;

async function render(element: React.ReactElement) {
  const renderer = createRoot();
  await act(async () => renderer.render(element));
  return renderer;
}

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const need = (renderer: Renderer, testID: string): TestInstance => {
  const found = byId(renderer, testID);
  if (found === undefined) throw new Error(`missing ${testID}`);
  return found;
};

const text = (node: TestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

async function fill(renderer: Renderer, testID: string) {
  await act(async () =>
    need(renderer, testID).props.onPasswordState({ nativeEvent: { empty: false, valid: true } }),
  );
}

async function press(renderer: Renderer, testID: string) {
  await act(async () => need(renderer, testID).props.onPress());
}

beforeEach(() => {
  vi.clearAllMocks();
  state.listing = undefined;
  state.wallets = undefined;
});

describe("VerifyBackupPasswordScreen", () => {
  it("没输密码不能提交；密码对 ⇒ 句柄交给验证命令、出「Password verified」完成页，Done 回中枢", async () => {
    state.verify.mockResolvedValue({ ok: true });
    const renderer = await render(<VerifyBackupPasswordScreen />);
    expect(need(renderer, "verify-backup-password-submit").props.disabled).toBe(true);

    await fill(renderer, "verify-backup-password-input");
    await press(renderer, "verify-backup-password-submit");

    expect(state.verify).toHaveBeenCalledWith("handle:verify-backup-password-input");
    expect(byId(renderer, "verify-backup-password-done")).toBeDefined();
    await press(renderer, "backup-password-done");
    expect(state.back).toHaveBeenCalled();
  });

  it("密码不对（与篡改同一句）⇒ 就地提示、留在本屏", async () => {
    state.verify.mockResolvedValue({ ok: false, reason: "wrongPassword" });
    const renderer = await render(<VerifyBackupPasswordScreen />);

    await fill(renderer, "verify-backup-password-input");
    await press(renderer, "verify-backup-password-submit");

    expect(text(need(renderer, "backup-password-error"))).toBe("Incorrect password. Try again.");
    expect(byId(renderer, "verify-backup-password-done")).toBeUndefined();

    // 提交时原生清空输入框（空状态）不撤提示；重新输入才撤
    await act(async () =>
      need(renderer, "verify-backup-password-input").props.onPasswordState({
        nativeEvent: { empty: true, valid: false },
      }),
    );
    expect(byId(renderer, "backup-password-error")).toBeDefined();
    await fill(renderer, "verify-backup-password-input");
    expect(byId(renderer, "backup-password-error")).toBeUndefined();
  });

  it("「Forgot password?」换到重置页（replace，重置完回到来处）", async () => {
    const renderer = await render(<VerifyBackupPasswordScreen />);

    await press(renderer, "backup-password-forgot");

    expect(state.replace).toHaveBeenCalledWith("/wallet/reset-backup-password");
  });
});

describe("ChangeBackupPasswordScreen", () => {
  it("当前密码 + 新密码两框都有效才能提交；两个句柄交给修改命令，成功出「Password changed」", async () => {
    state.change.mockResolvedValue({ ok: true });
    const renderer = await render(<ChangeBackupPasswordScreen />);
    expect(need(renderer, "change-backup-password-new").props.mode).toBe("create");

    await fill(renderer, "change-backup-password-current");
    expect(need(renderer, "change-backup-password-submit").props.disabled).toBe(true);
    await fill(renderer, "change-backup-password-new");
    await press(renderer, "change-backup-password-submit");

    expect(state.change).toHaveBeenCalledWith(
      "handle:change-backup-password-current",
      "handle:change-backup-password-new",
    );
    expect(byId(renderer, "change-backup-password-done")).toBeDefined();
  });

  it("当前密码不对 ⇒ 同一句提示；有「Forgot password?」入口", async () => {
    state.change.mockResolvedValue({ ok: false, reason: "wrongPassword" });
    const renderer = await render(<ChangeBackupPasswordScreen />);

    await fill(renderer, "change-backup-password-current");
    await fill(renderer, "change-backup-password-new");
    await press(renderer, "change-backup-password-submit");

    expect(text(need(renderer, "backup-password-error"))).toBe("Incorrect password. Try again.");
    expect(byId(renderer, "backup-password-forgot")).toBeDefined();
  });
});

describe("ResetBackupPasswordScreen", () => {
  const listing: CloudBackupListing = {
    provider: "icloud",
    keyFile: true,
    entries: [
      { vaultId: LOCAL, kind: "seed", sealedAt: 1 },
      { vaultId: LOCAL, kind: "walletMetadata", sealedAt: 1 },
      { vaultId: ELSEWHERE, kind: "seed", sealedAt: 1 },
      { vaultId: ELSEWHERE, kind: "walletMetadata", sealedAt: 1 },
    ],
  };
  const localWallet = {
    kind: "seed",
    name: "Recovery phrase 1",
    vaultId: LOCAL,
    accounts: [{ index: 0, address: LOCAL }],
    backup: "cloudBacked",
    backupUpdatedAt: 1,
    createdAt: 1,
  } as LocalWallet;

  async function readyToReset() {
    state.listing = { ok: true, listing };
    state.wallets = [localWallet];
    const renderer = await render(<ResetBackupPasswordScreen />);
    await fill(renderer, "reset-backup-password-input");
    return renderer;
  }

  it("提交前数出会删掉的条目（云端有、本机没有：这里 1 粒助记词）", async () => {
    const renderer = await readyToReset();

    const [plural] = need(renderer, "reset-backup-password-warning").queryAll(
      (element) => element.type === "Trans",
    );
    expect(plural?.props.values).toMatchObject({ removed: 1 });
  });

  it("清单读不到 ⇒ 只给通用的一句，不报数", async () => {
    const renderer = await render(<ResetBackupPasswordScreen />);

    const warning = need(renderer, "reset-backup-password-warning");
    expect(warning.queryAll((element) => element.type === "Trans")).toHaveLength(0);
    expect(text(warning)).toContain("will be deleted");
  });

  it("没勾选知情不能提交；勾选后句柄连同账户快照交给重置命令，成功刷新清单并出完成页", async () => {
    state.reset.mockResolvedValue({ ok: true, wallets: [localWallet], removedEntries: 2 });
    const renderer = await readyToReset();
    expect(need(renderer, "reset-backup-password-submit").props.disabled).toBe(true);

    await press(renderer, "reset-backup-password-ack");
    await press(renderer, "reset-backup-password-submit");

    expect(state.reset).toHaveBeenCalledWith("handle:reset-backup-password-input", state.snapshot);
    expect(state.invalidate).toHaveBeenCalledWith({ queryKey: ["listing"] });
    expect(byId(renderer, "reset-backup-password-done")).toBeDefined();
  });

  it("认证面上取消 ⇒ 什么都没变、不报错；上传中断 ⇒ 就地提示可重试", async () => {
    state.reset.mockRejectedValueOnce(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"));
    const renderer = await readyToReset();
    await press(renderer, "reset-backup-password-ack");

    await press(renderer, "reset-backup-password-submit");
    expect(byId(renderer, "backup-password-error")).toBeUndefined();
    expect(byId(renderer, "reset-backup-password-done")).toBeUndefined();

    state.reset.mockResolvedValueOnce({ ok: false, reason: "cloudUnreachable" });
    await press(renderer, "reset-backup-password-submit");
    expect(text(need(renderer, "backup-password-error"))).toBe(
      "Couldn’t reach the cloud. Check your connection and try again.",
    );
  });
});
