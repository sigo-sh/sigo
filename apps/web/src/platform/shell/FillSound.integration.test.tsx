// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { Address, HyperliquidRealtime } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { setSoundEnabled } from "@sigla/trade-settings";

import { FillSound } from "./FillSound";

const ALICE: Address = "0x0000000000000000000000000000000000000001";
let masterAddress: Address | undefined = ALICE;

// 会话 master 地址经真 useMasterAddress 读出（undefined = 未连接）；rerender 时按当前值重摆。
function AccountWrapper({ children }: { readonly children: ReactNode }) {
  return <TestAccountProvider account={masterAddress ?? null}>{children}</TestAccountProvider>;
}

const fillsFrame = (tids: number[], isSnapshot?: boolean) => ({
  user: ALICE,
  fills: tids.map((tid) => ({ coin: "ETH", px: "2700", sz: "0.01", tid })),
  ...(isSnapshot === undefined ? {} : { isSnapshot }),
});

describe("FillSound", () => {
  let fakeSubscriptionClient: FakeSubscriptionClient;
  let realtime: HyperliquidRealtime;
  let playAudio: ReturnType<typeof vi.spyOn>;
  // playNotificationSound 有 2s 节流：每次推帧前把时钟推过节流窗，隔离用例间状态。
  let now = 1_000_000;

  const pushFills = async (tids: number[], isSnapshot?: boolean) => {
    now += 10_000;
    vi.setSystemTime(now);
    act(() =>
      fakeSubscriptionClient.push("userFills", { user: ALICE }, fillsFrame(tids, isSnapshot)),
    );
    await Promise.resolve();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    masterAddress = ALICE;
    setSoundEnabled(true);
    fakeSubscriptionClient = new FakeSubscriptionClient();
    realtime = fakeSubscriptionClient.realtime();
    playAudio = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });

  afterEach(() => {
    playAudio.mockRestore();
    vi.useRealTimers();
    act(() => setSoundEnabled(false));
  });

  it("snapshot 不响；每个含新成交的帧恰好响一次，重复 tid 不再响", async () => {
    render(<FillSound realtime={realtime} />, { wrapper: AccountWrapper });
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`userFills:${ALICE}`]),
    );

    await pushFills([1, 2], true);
    expect(playAudio).not.toHaveBeenCalled();

    await pushFills([3, 4]);
    expect(playAudio).toHaveBeenCalledOnce();

    await pushFills([3]);
    // 重连回放 snapshot 不响
    await pushFills([1, 2, 3, 4], true);
    expect(playAudio).toHaveBeenCalledOnce();

    await pushFills([5]);
    expect(playAudio).toHaveBeenCalledTimes(2);
  });

  it("Fill sound 关闭时不订阅、任何成交都不响；重新打开后恢复", async () => {
    setSoundEnabled(false);
    render(<FillSound realtime={realtime} />, { wrapper: AccountWrapper });
    expect(fakeSubscriptionClient.activeKeys()).toEqual([]);

    act(() => setSoundEnabled(true));
    await waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`userFills:${ALICE}`]),
    );
    await pushFills([9]);
    expect(playAudio).toHaveBeenCalledOnce();

    act(() => setSoundEnabled(false));
    await waitFor(() => expect(fakeSubscriptionClient.activeKeys()).toEqual([]));
    await pushFills([10]);
    expect(playAudio).toHaveBeenCalledOnce();
  });

  it("未登录不订阅", () => {
    masterAddress = undefined;
    render(<FillSound realtime={realtime} />, { wrapper: AccountWrapper });
    expect(fakeSubscriptionClient.activeKeys()).toEqual([]);
  });
});
