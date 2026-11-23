// 「我」页落点分流（ADR-0286 §3-1 2026-11-19 修订）：已设名 → /users/<myId>；其余 → /traders/<myAddress>。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { useMyProfileHref } from "./useMyProfileHref";

const ADDRESS = "0x3b58a1d9000000000000000000000000000000a1" as Address;
const TRADER_HREF = { pathname: "/traders/[address]", params: { address: ADDRESS } };

const mocks = vi.hoisted(() => ({
  profileEntry: true,
  profile: null as null | { userId: string; username: string | null },
}));

vi.mock("../../../platform/users/useUserProfileEntryAvailable", () => ({
  useUserProfileEntryAvailable: () => mocks.profileEntry,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const cleanups: (() => void)[] = [];
/** 真 `useUserProfile` 读假资料会话（ADR-0323 §5）：`mocks.profile` 为 null = 资料读永不落定。 */
async function hrefOf() {
  let href: unknown;
  function Probe() {
    href = useMyProfileHref(ADDRESS);
    return null;
  }
  const profile = mocks.profile === null ? null : testUserProfile(mocks.profile);
  const users = createTestUserRuntime({
    ...(profile === null ? {} : { profile }),
    session: {
      readProfile: () =>
        profile === null ? new Promise<never>(() => undefined) : Promise.resolve(profile),
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(TestUserRuntimeProvider, { runtime: users }, createElement(Probe)),
      ),
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  cleanups.push(() => act(() => renderer.unmount()));
  return href;
}

beforeEach(() => {
  mocks.profileEntry = true;
  mocks.profile = null;
});
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

it("已设名 → 直接到 /users/<myId>（不经 /users/me 中转）", async () => {
  mocks.profile = { userId: "u-1", username: "ziyi" };
  expect(await hrefOf()).toEqual({ pathname: "/users/[userId]", params: { userId: "u-1" } });
});

it("未设名 → 自己地址的交易员页", async () => {
  mocks.profile = { userId: "u-1", username: null };
  expect(await hrefOf()).toEqual(TRADER_HREF);
});

it("资料未回 → 交易员页", async () => {
  expect(await hrefOf()).toEqual(TRADER_HREF);
});

it("个人资料能力关着（mainnet / Android）即使有名也走交易员页", async () => {
  mocks.profileEntry = false;
  mocks.profile = { userId: "u-1", username: "ziyi" };
  expect(await hrefOf()).toEqual(TRADER_HREF);
});
