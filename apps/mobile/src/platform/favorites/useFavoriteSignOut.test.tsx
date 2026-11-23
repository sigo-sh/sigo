import { act, createElement } from "react";
import type { AlertButton } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { expect, it, vi } from "vitest";

import { type FavoriteSyncController } from "@sigla/users";
import { createFavoriteSyncController } from "@sigla/users/shell";

import { useFavoriteSignOut } from "./useFavoriteSignOut";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const external = vi.hoisted(() => ({
  controller: undefined as FavoriteSyncController | undefined,
  alert: vi.fn<(title: string, message: string, buttons: AlertButton[]) => void>(),
  notify: vi.fn(),
  signOut: vi.fn(async () => undefined),
}));
vi.mock("react-native", () => ({ Alert: { alert: external.alert } }));
vi.mock("../feedback/feedback", () => ({ notify: external.notify }));
vi.mock("./mobileFavorites", () => ({
  get mobileFavorites() {
    return external.controller;
  },
}));
vi.mock("../users/mobileUserSession", () => ({
  mobileUserSession: {
    snapshot: () => ({
      apiOrigin: "https://api.testnet.sigla.pro",
      walletAddress: "0x" + "a".repeat(40),
      userId: "a",
      revision: 1,
      walletEpoch: 1,
    }),
  },
}));
vi.mock("@lingui/react", () => {
  const translate = (value: { message?: string }) => value.message ?? "";
  return { useLingui: () => ({ t: translate, _: translate, i18n: { _: translate } }) };
});

function Probe() {
  return createElement("Button", { onPress: useFavoriteSignOut(external.signOut) });
}

it("恢复未完成不能退出；恢复出待同步项后须确认，取消保留，确认才清理并退出", async () => {
  let restore!: (value: {
    items: [];
    pending: {
      id: string;
      marketType: "perps";
      marketKey: string;
      selected: boolean;
      baseVersion: number;
    }[];
  }) => void;
  const controller = createFavoriteSyncController({
    randomId: () => crypto.randomUUID(),
    storage: {
      read: () =>
        new Promise((resolve) => {
          restore = resolve;
        }),
      write: async () => undefined,
      remove: async () => undefined,
    },
  });
  external.controller = controller;
  const binding = controller.bindIdentity({
    apiOrigin: "https://api.testnet.sigla.pro",
    userId: "a",
    walletAddress: "0x" + "a".repeat(40),
    network: "testnet",
  });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot();
  await act(async () =>
    root.render(createElement(QueryClientProvider, { client }, createElement(Probe))),
  );
  const press = () => {
    const node = root.container.queryAll((item) => item.type === "Button")[0];
    if (!node) throw new Error("missing button");
    (node.props.onPress as () => void)();
  };
  await act(async () => press());
  expect(external.signOut).not.toHaveBeenCalled();
  expect(external.alert).not.toHaveBeenCalled();
  restore({
    items: [],
    pending: [
      {
        id: crypto.randomUUID(),
        marketType: "perps",
        marketKey: "BTC",
        selected: true,
        baseVersion: 0,
      },
    ],
  });
  await binding;
  await act(async () => press());
  expect(external.alert).toHaveBeenCalledOnce();
  expect(controller.snapshot().pendingCount).toBe(1);
  expect(external.signOut).not.toHaveBeenCalled();
  const confirm = external.alert.mock.calls[0]?.[2].find(
    (button) => button.style === "destructive",
  );
  await act(async () => confirm?.onPress?.());
  await vi.waitFor(() => expect(external.signOut).toHaveBeenCalledOnce());
  expect(controller.snapshot().pendingCount).toBe(0);
  await act(async () => root.unmount());
  client.clear();
});
