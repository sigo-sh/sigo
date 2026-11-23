// 首页 iCloud 备份失败提醒（SIGLA-1551）—— 只在「开关开着 + 静默同步持续失败」时亮；计数 = 秘密还在队列里的钱包名下账户 +
// 没传上去的观察地址；点进 Backup & recovery；× 收起本轮，下一次同步仍失败再亮。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { CloudBackupQueueEntry } from "@sigla/wallet";

import type { CloudBackupSyncStatus } from "../../../platform/key-vault/cloudBackupSyncRunner";
import { BackupHomeNotice } from "./BackupHomeNotice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  enabled: true,
  status: { pending: [], stalled: false } as CloudBackupSyncStatus,
  accounts: [] as SavedAccount[],
  push: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
// 源码只从 ui 入口拿 Icon：替身入口，免得真身把全部原语（reanimated 等）拖进来（SIGLA-1692）。
vi.mock("../../../ui", () => ({ Icon: () => null }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("@lingui/react", () => ({
  // `<Plural>` 展开成 `<Trans>`：复数分支与 `#` 都在 message 的 ICU 里，替身按 one / other 取一支印出来
  Trans: ({
    message,
    values,
  }: {
    message?: string;
    values?: Record<string, number>;
  }): ReactNode => {
    const count = Object.values(values ?? {})[0];
    if (message === undefined || count === undefined) return message ?? null;
    const branch = new RegExp(`${count === 1 ? "one" : "other"} \\{([^}]*)\\}`).exec(message);
    return (branch?.[1] ?? message).replace("#", String(count));
  },
  useLingui: () => {
    const translate = (descriptor: string | { id?: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
    return { _: translate, t: translate, i18n: { _: translate } };
  },
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ warning: "warning", text3: "text3" }),
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: undefined }),
}));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  useCloudBackupSettings: () => ({ enabled: state.enabled, passwordVerifiedAt: 1 }),
}));
vi.mock("../../../platform/key-vault/cloudBackupSyncRunner", () => ({
  useCloudBackupSyncStatus: () => state.status,
}));

const VAULT = "0x00000000000000000000000000000000000000a1" as Address;

function account(address: Address, source: SavedAccount["source"]): SavedAccount {
  return { address, source, nickname: undefined, hidden: false, lastUsedAt: 1 } as SavedAccount;
}

const ACCOUNTS = [
  account(VAULT, { kind: "localSeed", vaultId: VAULT, index: 0 }),
  account("0x00000000000000000000000000000000000000a2" as Address, {
    kind: "localSeed",
    vaultId: VAULT,
    index: 1,
  }),
];

const pendingSecret: CloudBackupQueueEntry = { vaultId: VAULT, kind: "seed", removal: false };

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function textOf(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

async function render() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(<BackupHomeNotice />));
  return renderer;
}

describe("BackupHomeNotice", () => {
  beforeEach(() => {
    state.enabled = true;
    state.accounts = ACCOUNTS;
    state.status = { pending: [], stalled: false };
    state.push.mockReset();
  });

  it("没在持续失败 / 开关关着 ⇒ 不亮", async () => {
    state.status = { pending: [pendingSecret], stalled: false };
    const first = await render();
    expect(byTestId(first.container, "home-backup-notice")).toBeUndefined();

    state.enabled = false;
    state.status = { pending: [pendingSecret], stalled: true };
    const second = await render();
    expect(byTestId(second.container, "home-backup-notice")).toBeUndefined();
  });

  it("持续失败 ⇒ 亮出没进备份的账户数（钱包名下全部账户），点进 Backup & recovery", async () => {
    state.status = {
      pending: [pendingSecret, { vaultId: VAULT, kind: "walletMetadata", removal: false }],
      stalled: true,
    };
    const renderer = await render();

    const notice = byTestId(renderer.container, "home-backup-notice")!;
    expect(textOf(notice)).toContain("2 accounts aren’t backed up");
    expect(textOf(notice)).toContain("iCloud backup failed. Tap to fix.");
    await act(async () => byTestId(renderer.container, "home-backup-notice-open")!.props.onPress());
    expect(state.push).toHaveBeenCalledWith("/wallet/backup-recovery");
  });

  it("只差元数据没同步上去 ⇒ 不报账户数，说备份不是最新", async () => {
    state.status = {
      pending: [{ vaultId: VAULT, kind: "walletMetadata", removal: false }],
      stalled: true,
    };
    const renderer = await render();

    expect(textOf(byTestId(renderer.container, "home-backup-notice")!)).toContain(
      "Your iCloud backup isn’t up to date",
    );
  });

  it("× 收起本轮；又同步了一次仍失败 ⇒ 再亮", async () => {
    state.status = { pending: [pendingSecret], stalled: true };
    const renderer = await render();
    await act(async () =>
      byTestId(renderer.container, "home-backup-notice-dismiss")!.props.onPress(),
    );
    expect(byTestId(renderer.container, "home-backup-notice")).toBeUndefined();

    state.status = { pending: [pendingSecret], stalled: true };
    await act(async () => renderer.render(<BackupHomeNotice />));
    expect(textOf(byTestId(renderer.container, "home-backup-notice")!)).toContain(
      "2 accounts aren’t backed up",
    );
  });
});
