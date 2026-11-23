// Add account 二级页（SIGLA-2077 / ADR-0182 决策 3 修订）：Create · Import 常驻，Restore from iCloud 仅云端有缺口时出现，
// 有助记词时页底「Use a separate recovery phrase」链接；mobile 没有 Connect 组。
// 过闸不在本页（在账户 sheet 的「Add account」按钮上，见 AccountsSheet.test），这里只验用户可见行为与导航目标。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalWallet } from "@sigla/wallet";

import { AddAccountScreen } from "./AddAccountScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  wallets: undefined as readonly LocalWallet[] | undefined,
  cloudOnly: 0,
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.push, back: state.back }),
}));
// 复数副标题带 ICU 与 values，替身交给真 i18n 实例渲染（en 无 catalog ⇒ 回落 message）
vi.mock("@lingui/react", async () => {
  const { i18n } = await vi.importActual<typeof import("@lingui/core")>("@lingui/core");
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const translate = (descriptor: Parameters<typeof i18n._>[0]) => i18n._(descriptor);
  const Trans = ({ id, message, values }: { id: string; message?: string; values?: object }) =>
    i18n._(
      id,
      values as Record<string, unknown> | undefined,
      message === undefined ? undefined : { message },
    );
  return { Trans, useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
}));
vi.mock("../../../../platform/key-vault/cloudBackupQueries", () => ({
  useCloudOnlyWalletCount: () => state.cloudOnly,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", text3: "text3" }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../../ui/primitives/card/Card")),
  Header: "Header",
}));

const SEED = {
  kind: "seed",
  name: "Recovery phrase 1",
  vaultId: "0x0000000000000000000000000000000000001000",
  accounts: [{ index: 0, address: "0x0000000000000000000000000000000000001000" }],
  backup: "unbacked",
  backupUpdatedAt: undefined,
  createdAt: 1,
} as const satisfies LocalWallet;

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<AddAccountScreen />));
  return renderer;
}

type Renderer = Awaited<ReturnType<typeof render>>;

const entryIds = (renderer: Renderer) =>
  renderer.container
    .queryAll((element) => /^add-account-/.test(String(element.props.testID ?? "")))
    .map((element: TestInstance) => String(element.props.testID).replace("add-account-", ""));

const entry = (renderer: Renderer, id: string) =>
  renderer.container.queryAll((element) => element.props.testID === `add-account-${id}`)[0]!;

beforeEach(() => {
  state.push.mockReset();
  state.back.mockReset();
  state.wallets = [SEED];
  state.cloudOnly = 0;
});

describe("AddAccountScreen 二级页", () => {
  it("常驻 Create / Import 两项；没有社交 / 外部钱包 / 关联桌面 / 观察入口", async () => {
    const renderer = await render();

    expect(entryIds(renderer)).toEqual(["createAccount", "importWallet", "separate-phrase"]);
  });

  it("有助记词：Create 副标题说「加进现有助记词」，进新建账户页", async () => {
    const renderer = await render();

    expect(entry(renderer, "createAccount").props).toMatchObject({
      accessibilityLabel: "Create account",
      accessibilityHint: "Added to your recovery phrase",
    });
    await act(async () => entry(renderer, "createAccount").props.onPress());
    expect(state.push).toHaveBeenCalledExactlyOnceWith("/wallet/new-account");
  });

  it("没有助记词：Create 等同新建助记词，副标题照实说，且无「另起一套」链接", async () => {
    state.wallets = [];
    const renderer = await render();

    expect(entry(renderer, "createAccount").props.accessibilityHint).toBe(
      "Sets up a recovery phrase for you",
    );
    expect(entryIds(renderer)).not.toContain("separate-phrase");
    await act(async () => entry(renderer, "createAccount").props.onPress());
    expect(state.push).toHaveBeenCalledExactlyOnceWith("/wallet/create");
  });

  it("Import wallet 带标题 / 副标题，进导入页", async () => {
    const renderer = await render();

    expect(entry(renderer, "importWallet").props).toMatchObject({
      accessibilityLabel: "Import wallet",
      accessibilityHint: "Recovery phrase or private key",
    });
    await act(async () => entry(renderer, "importWallet").props.onPress());
    expect(state.push).toHaveBeenCalledExactlyOnceWith("/wallet/import");
  });

  it("云端无缺口时不出现 Restore from iCloud", async () => {
    const renderer = await render();

    expect(entryIds(renderer)).not.toContain("restoreCloud");
  });

  it.each([
    [1, "1 account not on this iPhone"],
    [3, "3 accounts not on this iPhone"],
  ])("云端缺 %i 个 ⇒ 出现 Restore from iCloud，副标题单复数正确并进恢复页", async (count, hint) => {
    state.cloudOnly = count;
    const renderer = await render();

    expect(entry(renderer, "restoreCloud").props.accessibilityLabel).toBe("Restore from iCloud");
    expect(
      JSON.stringify(
        renderer.container.queryAll((el) => el.props.testID === "add-account-restoreCloud")[0],
      ),
    ).toContain(hint);
    await act(async () => entry(renderer, "restoreCloud").props.onPress());
    expect(state.push).toHaveBeenCalledExactlyOnceWith("/wallet/restore");
  });

  it("有助记词时页底链接「Use a separate recovery phrase」另起一套", async () => {
    const renderer = await render();

    await act(async () => entry(renderer, "separate-phrase").props.onPress());
    expect(state.push).toHaveBeenCalledExactlyOnceWith("/wallet/create");
  });
});
