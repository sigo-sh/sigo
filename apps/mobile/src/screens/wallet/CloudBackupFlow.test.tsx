// 打开 App 级云备份开关（ADR-0183）：setup / join 两形态的输入框、提交带上已保存账户里的账户名 / 隐藏 / 观察地址、
// 失败按原因内联提示留在本屏重试（SIGLA-1497），生物识别取消仍是「什么都没变」，不出错误。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { EnableCloudBackupResult } from "@sigla/wallet";
import { KeyVaultError } from "@sigla/wallet/testing";

import { CloudBackupFlow } from "./CloudBackupFlow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  plan: {
    data: { ok: true, mode: "setup", localWallets: 2 } as unknown,
    isError: false,
  },
  accounts: [] as SavedAccount[],
  enableCloudBackup: vi.fn<(...args: unknown[]) => Promise<EnableCloudBackupResult>>(),
  stage: vi.fn<() => Promise<string>>(),
  onDone: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: (props: Record<string, unknown>) => createElement("Trans", props),
  };
});
vi.mock("../../../modules/sigla-key-vault/src", () => ({
  passwordInputHeight: () => 100,
  PasswordInputView: ({
    ref,
    ...props
  }: { ref?: { current: unknown } } & Record<string, unknown>) => {
    if (ref) ref.current = { stage: state.stage };
    return createElement("PasswordInputView", props);
  },
}));
vi.mock("../../platform/auth/activeAccountStore", () => ({
  savedAccountRegistry: { snapshot: () => ({ accounts: state.accounts }) },
}));
vi.mock("../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: undefined }),
}));
vi.mock("../../platform/key-vault/cloudBackupQueries", () => ({
  cloudBackupQueryKeys: { listing: ["listing"] },
  useCloudBackupPlan: () => ({ ...state.plan, refetch: vi.fn() }),
  cloudProviderLabel: () => "Google Drive",
  useCloudBackupAvailability: () => ({
    data: { available: true, provider: "googleDrive" },
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../platform/key-vault/localWallets", () => ({
  localWalletCommands: { enableCloudBackup: state.enableCloudBackup },
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primaryForeground: "primaryForeground" }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
  Button: "Button",
  FormScrollView: "FormScrollView",
}));
vi.mock("./PasswordStrength", () => ({ PasswordStrength: "PasswordStrength" }));
vi.mock("./backup-password/BackupPasswordParts", () => ({
  ForgotPasswordLink: () => createElement("ForgotPasswordLink", { testID: "forgot-link" }),
}));

const DERIVED = "0x00000000000000000000000000000000000000aa";

const byTestId = (renderer: ReturnType<typeof createRoot>, testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const errorText = (renderer: ReturnType<typeof createRoot>) => {
  const error: TestInstance | undefined = byTestId(renderer, "cloud-backup-error");
  return error?.children.join("");
};

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<CloudBackupFlow onDone={state.onDone} />));
  return renderer;
}

async function renderAndSubmit() {
  const renderer = await render();
  await act(async () =>
    byTestId(renderer, "cloud-backup-password")!.props.onPasswordState({
      nativeEvent: { empty: false, valid: true },
    }),
  );
  await act(async () => byTestId(renderer, "cloud-backup-submit")!.props.onPress());
  return renderer;
}

describe("CloudBackupFlow", () => {
  beforeEach(() => {
    state.enableCloudBackup.mockReset();
    state.stage.mockReset().mockResolvedValue("handle-1");
    state.onDone.mockReset();
    state.plan = { data: { ok: true, mode: "setup", localWallets: 2 }, isError: false };
    state.accounts = [
      {
        address: DERIVED,
        source: { kind: "localSeed", vaultId: DERIVED, index: 0 },
        nickname: "Main",
        addedAt: 1,
        lastUsedAt: 1,
        hidden: true,
      },
    ] as SavedAccount[];
  });

  it("setup 形态：设定 + 确认两框、强度条与不可找回提示；条目数 = 本地钱包数", async () => {
    const renderer = await render();

    expect(byTestId(renderer, "cloud-backup-password")!.props.mode).toBe("create");
    expect(byTestId(renderer, "cloud-backup-warning")).toBeDefined();
    const count = byTestId(renderer, "cloud-backup-count")!.children[0] as TestInstance;
    expect(count.props.values).toMatchObject({ count: 2 });
  });

  it("join 形态（云端已有一套）：单个输入框，不出强度条", async () => {
    state.plan = { data: { ok: true, mode: "join", localWallets: 1 }, isError: false };
    const renderer = await render();

    expect(byTestId(renderer, "cloud-backup-password")!.props.mode).toBe("enter");
    expect(byTestId(renderer, "cloud-backup-warning")).toBeUndefined();
    // 忘了既有那套的密码：入口通往重置（SIGLA-1552）
    expect(byTestId(renderer, "forgot-link")).toBeDefined();
  });

  it("setup 形态是设新密码，没有「Forgot password?」", async () => {
    const renderer = await render();

    expect(byTestId(renderer, "forgot-link")).toBeUndefined();
  });

  it("提交：句柄连同提交时的账户名 / 隐藏状态交给命令，成功即完成", async () => {
    state.enableCloudBackup.mockResolvedValue({ ok: true, joined: false, wallets: [] });
    await renderAndSubmit();

    const [handle, snapshot] = state.enableCloudBackup.mock.calls[0] as [
      string,
      {
        accountOf: (address: string) => unknown;
      },
    ];
    expect(handle).toBe("handle-1");
    expect(snapshot.accountOf(DERIVED)).toEqual({ name: "Main", hidden: true });
    expect(snapshot.accountOf("0x0000000000000000000000000000000000000001")).toBeUndefined();
    expect(state.onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["authRequired", "Allow Sigla to store its backup in your Google Drive, then try again."],
    ["noAccount", "Sign in to iCloud and turn on iCloud Drive in Settings, then try again."],
    [
      "unsupported",
      "This device doesn’t support cloud backup. Write down your recovery phrase instead.",
    ],
  ] as const)("云端不可用（%s）⇒ 按原因提示，留在本屏可重试", async (unavailable, message) => {
    state.enableCloudBackup.mockResolvedValue({
      ok: false,
      reason: "cloudUnavailable",
      unavailable,
    });
    const renderer = await renderAndSubmit();

    expect(errorText(renderer)).toBe(message);
    expect(state.onDone).not.toHaveBeenCalled();
    expect(byTestId(renderer, "cloud-backup-password")).toBeDefined();
    expect(byTestId(renderer, "cloud-backup-submit")!.props.disabled).toBe(false);
  });

  it.each([
    ["weakPassword", "This password is too weak. Choose a longer, less common one."],
    ["wrongPassword", "Incorrect password. Check it and try again."],
    ["cloudUnreachable", "Couldn’t reach the cloud. Check your connection and try again."],
  ] as const)("业务拒绝 %s ⇒ 对应提示", async (reason, message) => {
    state.enableCloudBackup.mockResolvedValue({ ok: false, reason });
    const renderer = await renderAndSubmit();

    expect(errorText(renderer)).toBe(message);
    expect(state.onDone).not.toHaveBeenCalled();
  });

  it("生物识别取消（ERR_VAULT_USER_CANCELED）⇒ 不出错误", async () => {
    state.enableCloudBackup.mockRejectedValue(
      new KeyVaultError("ERR_VAULT_USER_CANCELED", "user canceled"),
    );
    const renderer = await renderAndSubmit();

    expect(byTestId(renderer, "cloud-backup-error")).toBeUndefined();
    expect(state.onDone).not.toHaveBeenCalled();
  });

  it("其他金库异常 ⇒ 通用失败提示", async () => {
    state.enableCloudBackup.mockRejectedValue(new KeyVaultError("ERR_VAULT_INTERNAL", "boom"));
    const renderer = await renderAndSubmit();

    expect(errorText(renderer)).toBe(
      "Couldn’t turn on the backup. Enter the password again and retry.",
    );
  });
});
