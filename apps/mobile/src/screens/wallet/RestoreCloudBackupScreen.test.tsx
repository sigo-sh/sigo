// 从云备份恢复（ADR-0183 决策 6）：清单概况 → 一次密码 → 结果页（恢复数 / skipped / 被拒条目 / 重新开启交易提示）；
// 列清单 / 提交恢复时取消 Google Drive 授权 ⇒ 出 authRequired 引导并可重试，不静默（SIGLA-1497）；错误密码同一句提示。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RestoreFromCloudOutcome } from "@sigla/account";
import type { ListCloudBackupsResult } from "@sigla/wallet";

import { RestoreCloudBackupScreen } from "./RestoreCloudBackupScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  listing: { data: undefined as unknown, isError: false },
  refetch: vi.fn(),
  restoreFromCloud: vi.fn<(input: { handle: string }) => Promise<RestoreFromCloudOutcome>>(),
  stage: vi.fn<() => Promise<string>>(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Linking: { openSettings: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    Trans: "Trans",
    useLingui: () => ({ _: translate, i18n: { _: translate, date: () => "date" } }),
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
vi.mock("../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { restoreFromCloud: state.restoreFromCloud },
}));
vi.mock("../../platform/auth/activeAccountStore", () => ({ savedAccountRegistry: {} }));
vi.mock("../../platform/key-vault/localWallets", () => ({ localWalletCommands: {} }));
vi.mock("../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../../platform/key-vault/cloudBackupQueries", () => ({
  cloudBackupQueryKeys: { listing: ["listing"] },
  useCloudBackupListing: () => ({ ...state.listing, refetch: state.refetch }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    foreground: "foreground",
    text3: "text3",
    primaryForeground: "primaryForeground",
  }),
}));
vi.mock("../../ui", async () => ({
  Screen: "Screen",
  ...(await vi.importActual("../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../ui/primitives/icon-hero/IconHero")),
  ...(await vi.importActual("../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
  Button: "Button",
  FormScrollView: "FormScrollView",
  Header: "Header",
}));
vi.mock("../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => vi.fn(),
}));

const byTestId = (renderer: ReturnType<typeof createRoot>, testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const texts = (renderer: ReturnType<typeof createRoot>) =>
  renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""));

const VAULT = "0x00000000000000000000000000000000000000aa";
const SECOND = "0x00000000000000000000000000000000000000cc";
const FOUND: ListCloudBackupsResult = {
  ok: true,
  listing: {
    provider: "icloud",
    keyFile: true,
    entries: [
      { vaultId: VAULT, kind: "seed", sealedAt: 1 },
      { vaultId: VAULT, kind: "walletMetadata", sealedAt: 2 },
    ],
  },
};

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<RestoreCloudBackupScreen />));
  return renderer;
}

async function submit(renderer: ReturnType<typeof createRoot>) {
  await act(async () =>
    byTestId(renderer, "restore-password")!.props.onPasswordState({
      nativeEvent: { empty: false, valid: true },
    }),
  );
  await act(async () => byTestId(renderer, "restore-submit")!.props.onPress());
}

describe("RestoreCloudBackupScreen", () => {
  beforeEach(() => {
    state.refetch.mockReset();
    state.restoreFromCloud.mockReset();
    state.stage.mockReset().mockResolvedValue("handle-1");
    state.listing = { data: FOUND, isError: false };
  });

  it("有备份：先列概况（助记词数），一个密码框，无勾选", async () => {
    const renderer = await render();

    expect(byTestId(renderer, "restore-summary")).toBeDefined();
    expect(texts(renderer)).toEqual(expect.arrayContaining(["Recovery phrases", "1"]));
    expect(texts(renderer)).not.toContain("Watched addresses");
    expect(texts(renderer)).not.toContain("Private keys");
    expect(byTestId(renderer, "restore-password")!.props.mode).toBe("enter");
  });

  it("云端没有密钥文件 ⇒ 没有可恢复的备份，不出密码框", async () => {
    state.listing = {
      data: { ok: true, listing: { provider: "icloud", keyFile: false, entries: [] } },
      isError: false,
    };
    const renderer = await render();

    expect(byTestId(renderer, "restore-none")).toBeDefined();
    expect(byTestId(renderer, "restore-password")).toBeUndefined();
  });

  it("提交：句柄交给账户切换命令，结果页报恢复数并提示重新开启交易；超上限 / 被拒条目分别说明", async () => {
    state.restoreFromCloud.mockResolvedValue({
      outcome: "restored",
      address: VAULT,
      addresses: [VAULT, SECOND],
      skipped: 2,
      rejectedEntries: 1,
    });
    const renderer = await render();
    await submit(renderer);

    expect(state.restoreFromCloud).toHaveBeenCalledWith({ handle: "handle-1" });
    expect(byTestId(renderer, "restore-done")).toBeDefined();
    const title = byTestId(renderer, "restore-done-title")!.children[0] as TestInstance;
    expect(title.props.values).toMatchObject({ restored: 2 });
    expect(byTestId(renderer, "restore-enable-trading-hint")).toBeDefined();
    expect(byTestId(renderer, "restore-skipped")).toBeDefined();
    expect(byTestId(renderer, "restore-rejected")).toBeDefined();
  });

  it("全都已在本机 ⇒ Already on this device，不出 skipped / 交易提示", async () => {
    state.restoreFromCloud.mockResolvedValue({
      outcome: "existing",
      address: VAULT,
      rejectedEntries: 0,
    });
    const renderer = await render();
    await submit(renderer);

    expect(texts(renderer)).toContain("Already on this device");
    expect(byTestId(renderer, "restore-skipped")).toBeUndefined();
    expect(byTestId(renderer, "restore-enable-trading-hint")).toBeUndefined();
  });

  it("错误密码 ⇒ 同一句提示，留在密码步", async () => {
    state.restoreFromCloud.mockResolvedValue({ outcome: "rejected", reason: "decryptionFailed" });
    const renderer = await render();
    await submit(renderer);

    expect(byTestId(renderer, "restore-error")!.children.join("")).toBe(
      "Couldn’t unlock this backup. Check the password and try again.",
    );
    expect(byTestId(renderer, "restore-done")).toBeUndefined();
  });

  it("列清单时取消 Google Drive 授权（authRequired）⇒ 授权引导 + 重试", async () => {
    state.listing = {
      data: { ok: false, reason: "cloudUnavailable", unavailable: "authRequired" },
      isError: false,
    };
    const renderer = await render();

    expect(byTestId(renderer, "cloud-backup-unavailable")).toBeDefined();
    expect(texts(renderer)).toContain(
      "Allow Sigla to store its backup in your Google Drive, then try again.",
    );
    await act(async () => byTestId(renderer, "cloud-backup-retry")!.props.onPress());
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it("输密码恢复时取消 Google Drive 授权 ⇒ 内联授权引导，留在密码步可重试", async () => {
    state.restoreFromCloud.mockResolvedValue({
      outcome: "rejected",
      reason: "cloudUnavailable",
      unavailable: "authRequired",
    });
    const renderer = await render();
    await submit(renderer);

    expect(byTestId(renderer, "restore-error")!.children.join("")).toBe(
      "Allow Sigla to store its backup in your Google Drive, then try again.",
    );
    expect(byTestId(renderer, "restore-submit")!.props.disabled).toBe(false);
  });
});
