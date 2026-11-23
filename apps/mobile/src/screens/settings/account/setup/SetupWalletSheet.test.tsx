// 首次使用 sheet（SIGLA-1530）：无云备份 / 有云备份两态的按钮顺序、「Restore N items」直达恢复页、
// 云清单读失败不当作无备份（可重试）、有账户自动收起。首次设置不再开「其他方式」。
// SIGLA-1909：body 不再自己关 sheet / 导航，出口经 `onExit` 交给写意图门宿主（关闭完成后再导航）。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SetupWalletSheet } from "./SetupWalletSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  branch: { kind: "guest" } as { kind: string },
  listing: { data: undefined as unknown, isError: false, isFetching: false },
  refetch: vi.fn(),
  onExit: vi.fn(),
  onClose: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    Trans: "Trans",
    useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
  };
});
vi.mock("../../../../platform/auth/AuthGate", () => ({ useAuthGateBranch: () => state.branch }));
vi.mock("../../../../platform/key-vault/cloudBackupQueries", () => ({
  cloudProviderLabel: () => "iCloud",
  useCloudProviderLabel: () => "iCloud",
  useCloudBackupAvailability: () => ({ data: { available: true, provider: "icloud" } }),
  useCloudBackupListing: () => ({ ...state.listing, refetch: state.refetch }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground" }),
}));
vi.mock("../../../../ui", () => ({
  Spinner: "Spinner",
  Button: "Button",
  SheetHeader: ({
    title,
    titleTestID,
    cancel,
    close,
  }: {
    title: ReactNode;
    titleTestID?: string;
    cancel?: { label: string; onPress: () => void; testID?: string };
    close?: boolean;
  }) =>
    createElement(
      "View",
      { testID: "setup-header" },
      createElement("Text", { testID: titleTestID, accessibilityRole: "header" }, title),
      cancel === undefined
        ? null
        : createElement("Pressable", {
            accessibilityLabel: cancel.label,
            onPress: cancel.onPress,
            testID: cancel.testID,
          }),
      close === false || cancel !== undefined
        ? null
        : createElement("Pressable", { testID: "sheet-header-close" }),
    ),
}));

async function render() {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(<SetupWalletSheet onExit={state.onExit} onClose={state.onClose} />),
  );
  return renderer;
}

const byId = (renderer: Awaited<ReturnType<typeof render>>, testID: string) =>
  renderer.container.queryAll((el: TestInstance) => el.props.testID === testID)[0];

/** 三枚主按钮（含加载占位）按页面顺序的 testID。 */
const order = (renderer: Awaited<ReturnType<typeof render>>) =>
  renderer.container
    .queryAll((el: TestInstance) =>
      ["setup-create", "setup-import", "setup-restore", "setup-cloud-loading"].includes(
        String(el.props.testID),
      ),
    )
    .map((el: TestInstance) => String(el.props.testID));

const backups = (count: number) => ({
  ok: true,
  listing: {
    keyFile: true,
    entries: Array.from({ length: count }, (_, i) => ({ vaultId: `0x${i}`, kind: "seed" })),
  },
});

describe("SetupWalletSheet", () => {
  beforeEach(() => {
    state.branch = { kind: "guest" };
    state.listing = { data: backups(0), isError: false, isFetching: false };
    state.refetch.mockReset();
    state.onExit.mockReset();
    state.onClose.mockReset();
  });

  it("顶栏居中任务名，关闭在左侧，说明留在正文", async () => {
    const renderer = await render();

    expect(byId(renderer, "setup-title")!.children.join("")).toBe("Set up your wallet");
    expect(byId(renderer, "setup-title")!.props.accessibilityRole).toBe("header");
    expect(byId(renderer, "setup-close")!.props.accessibilityLabel).toBe("Close");
    expect(byId(renderer, "sheet-header-close")).toBeUndefined();
    expect(byId(renderer, "setup-header")!.children.join("")).not.toContain("You need a wallet");

    await act(async () => byId(renderer, "setup-close")!.props.onPress());
    expect(state.onClose).toHaveBeenCalledOnce();
    expect(state.onExit).not.toHaveBeenCalled();
  });

  it("无云备份：新建（主）/ 导入 / 恢复，标题 Set up your wallet", async () => {
    const renderer = await render();

    expect(order(renderer)).toEqual(["setup-create", "setup-import", "setup-restore"]);
    expect(byId(renderer, "setup-create")!.props.variant).toBe("primary");
    expect(byId(renderer, "setup-restore")!.props.variant).toBe("secondary");
    expect(byId(renderer, "setup-title")!.children.join("")).toBe("Set up your wallet");
  });

  it("有云备份：Restore N items（主）置顶 / 新建 / 导入，标题 Welcome back", async () => {
    state.listing = { data: backups(3), isError: false, isFetching: false };
    const renderer = await render();

    expect(order(renderer)).toEqual(["setup-restore", "setup-create", "setup-import"]);
    expect(byId(renderer, "setup-restore")!.props.variant).toBe("primary");
    expect(byId(renderer, "setup-create")!.props.variant).toBe("secondary");
    expect(byId(renderer, "setup-title")!.children.join("")).toBe("Welcome back");
    const label = byId(renderer, "setup-restore")!.children[0] as TestInstance;
    expect(label.props.values).toMatchObject({ 0: 3 });
  });

  it("Restore N items ⇒ 收起并进恢复页（一次密码恢复全部）", async () => {
    state.listing = { data: backups(2), isError: false, isFetching: false };
    const renderer = await render();

    await act(async () => byId(renderer, "setup-restore")!.props.onPress());

    expect(state.onExit).toHaveBeenCalledTimes(1);
    expect(state.onExit).toHaveBeenCalledWith({ kind: "navigate", href: "/wallet/restore" });
  });

  it("新建 / 导入各进对应页，没有「其他方式」", async () => {
    const renderer = await render();

    expect(byId(renderer, "setup-other-ways")).toBeUndefined();
    await act(async () => byId(renderer, "setup-create")!.props.onPress());
    await act(async () => byId(renderer, "setup-import")!.props.onPress());

    expect(state.onExit.mock.calls.map(([exit]) => exit.href)).toEqual([
      { pathname: "/wallet/create", params: { returnTo: "previous" } },
      { pathname: "/wallet/import", params: { kind: "mnemonic", returnTo: "previous" } },
    ]);
  });

  it("云清单读失败 ⇒ 不当作无备份：给提示，恢复位变重试而非进恢复页", async () => {
    state.listing = {
      data: { ok: false, reason: "cloudUnavailable", unavailable: "noAccount" },
      isError: false,
      isFetching: false,
    };
    const renderer = await render();

    expect(byId(renderer, "setup-cloud-unreadable")).toBeDefined();
    expect(byId(renderer, "setup-title")!.children.join("")).toBe("Set up your wallet");
    await act(async () => byId(renderer, "setup-restore")!.props.onPress());
    expect(state.refetch).toHaveBeenCalledTimes(1);
    expect(state.onExit).not.toHaveBeenCalled();
  });

  it("读抛错（isError 无数据）同样按读不到处理", async () => {
    state.listing = { data: undefined, isError: true, isFetching: false };
    const renderer = await render();

    expect(byId(renderer, "setup-cloud-unreadable")).toBeDefined();
    expect(byId(renderer, "setup-restore")).toBeDefined();
  });

  it("设备不支持云备份 ⇒ 不显示恢复位", async () => {
    state.listing = {
      data: { ok: false, reason: "cloudUnavailable", unavailable: "unsupported" },
      isError: false,
      isFetching: false,
    };
    const renderer = await render();

    expect(order(renderer)).toEqual(["setup-create", "setup-import"]);
  });

  it("清单读取中 ⇒ 恢复位是占位，不闪成无备份态", async () => {
    state.listing = { data: undefined, isError: false, isFetching: true };
    const renderer = await render();

    expect(order(renderer)).toEqual(["setup-create", "setup-import", "setup-cloud-loading"]);
  });

  it("有账户（authed）⇒ 自动收起", async () => {
    state.branch = { kind: "authed" };
    await render();

    expect(state.onExit).toHaveBeenCalledWith({ kind: "completed" });
  });
});
