// 删除本地钱包的确认面（SIGLA-1550 / ADR-0183 决策 8）：App 级云备份开着 ⇒ 写明「同时从 iCloud 备份中删除」，
// 删完按云端结果提示（已删 / 待补删）；开关关着 ⇒ 不提云端。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DeleteLocalWalletOutcome } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { LocalWallet } from "@sigla/wallet";

import { DeleteWalletScreen } from "./DeleteWalletScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const VAULT = `0x${"1".padStart(40, "0")}` as Address;

const state = vi.hoisted(() => ({
  wallets: [] as readonly LocalWallet[],
  cloudBackup: { enabled: true, passwordVerifiedAt: 1 as number | undefined },
  deleteLocalWallet: vi.fn<() => Promise<DeleteLocalWalletOutcome>>(),
  notify: vi.fn(),
  dismissAll: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ vaultId: VAULT }),
  useRouter: () => ({ back: vi.fn(), dismissAll: state.dismissAll }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { deleteLocalWallet: state.deleteLocalWallet },
  useAccountSwitchGate: () => ({ kind: "open" }),
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../platform/key-vault/cloudBackupQueries", () => ({
  useCloudProviderLabel: () => "iCloud",
}));
vi.mock("../../platform/key-vault/localWallets", () => ({
  beginBackupSession: vi.fn(),
  beginKeyExportSession: vi.fn(),
  localWalletCommands: {},
  useCloudBackupSettings: () => state.cloudBackup,
  useLocalWallets: () => state.wallets,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", short: "short" }),
}));
vi.mock("../../ui", async () => ({
  Screen: "Screen",
  ...(await vi.importActual("../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../ui/primitives/icon-hero/IconHero")),
  BottomActionBar: "Footer",
  Button: "Button",
  FormScrollView: "FormScrollView",
  Header: "Header",
}));
vi.mock("../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => vi.fn(),
}));
vi.mock("./ManualBackupFlow", () => ({ ManualBackupFlow: "ManualBackupFlow" }));

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<DeleteWalletScreen />));
  return renderer;
}
type Renderer = Awaited<ReturnType<typeof render>>;

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const text = (node: TestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

async function confirm(renderer: Renderer) {
  await act(async () => byId(renderer, "delete-wallet-confirm")?.props.onPress());
}

beforeEach(() => {
  vi.clearAllMocks();
  state.wallets = [
    {
      kind: "seed",
      name: "Savings",
      vaultId: VAULT,
      accounts: [{ index: 0, address: VAULT }],
      backup: "fullyBacked",
      backupUpdatedAt: 1,
      createdAt: 1,
    },
  ];
  state.cloudBackup = { enabled: true, passwordVerifiedAt: 1 };
});

describe("DeleteWalletScreen", () => {
  it("云备份开着：确认面写明同时从 iCloud 备份中删除；删完提示已从本机与备份删除", async () => {
    state.deleteLocalWallet.mockResolvedValue({
      outcome: "deleted",
      removedAddresses: [VAULT],
      cloudBackup: "deleted",
    });
    const renderer = await render();

    const notice = byId(renderer, "delete-wallet-cloud");
    expect(notice && text(notice)).toBe(
      "This also deletes it from your {provider} backup, so restoring won’t bring it back. Make sure your written copy is safe.",
    );
    await confirm(renderer);

    expect(state.notify).toHaveBeenCalledWith(
      "Recovery phrase removed from this device and your {provider} backup.",
      "success",
    );
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
  });

  it("云端没删成（离线）⇒ 本机已删，提示稍后自动从备份删", async () => {
    state.deleteLocalWallet.mockResolvedValue({
      outcome: "deleted",
      removedAddresses: [VAULT],
      cloudBackup: "pending",
    });
    const renderer = await render();
    await confirm(renderer);

    expect(state.notify).toHaveBeenCalledWith(
      "Removed from this device. It will be deleted from your {provider} backup once {provider} can be reached.",
      "success",
    );
  });

  it("云备份关着：确认面与结果提示都不提云端", async () => {
    state.cloudBackup = { enabled: false, passwordVerifiedAt: undefined };
    state.deleteLocalWallet.mockResolvedValue({
      outcome: "deleted",
      removedAddresses: [VAULT],
      cloudBackup: "deleted",
    });
    const renderer = await render();

    expect(byId(renderer, "delete-wallet-cloud")).toBeUndefined();
    await confirm(renderer);
    expect(state.notify).toHaveBeenCalledWith(
      "Recovery phrase removed from this device.",
      "success",
    );
  });

  it("名下有账户：提示 Bot 仍在云端运行（SIGLA-1664）", async () => {
    expect(byId(await render(), "delete-wallet-bot-notice")).toBeDefined();
  });
});
