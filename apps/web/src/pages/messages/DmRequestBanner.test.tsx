// 消息请求横幅（SIGLA-2149）：三个动作 Delete / Block and report / Accept，举报入口只负责开弹窗。
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { DmIncomingRequestBanner } from "./DmRequestBanner";

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

describe("DmIncomingRequestBanner", () => {
  it("Block and report 打开举报弹窗，Delete / Accept 交回调用方", async () => {
    const onRespond = vi.fn(async () => true);
    const onBlockAndReport = vi.fn();
    render(
      <I18nProvider i18n={i18n}>
        <DmIncomingRequestBanner
          peerName="Nova"
          reputation={{
            joinedAt: "2026-10-01T00:00:00.000Z",
            volume30d: new BigNumber("184200"),
            accountValueTier: "10k_100k",
            statsPrivate: false,
          }}
          spamSignal={null}
          sharedGroup={false}
          onRespond={onRespond}
          onBlockAndReport={onBlockAndReport}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("dm-request-banner")).toBeTruthy();
    expect(screen.queryByTestId("dm-request-shared-group")).toBeNull();
    expect(screen.getByTestId("dm-request-delete")).toBeTruthy();
    expect(screen.getByTestId("dm-request-block-report")).toBeTruthy();
    expect(screen.getByTestId("dm-request-accept")).toBeTruthy();

    fireEvent.click(screen.getByTestId("dm-request-block-report"));
    expect(onBlockAndReport).toHaveBeenCalledOnce();

    await act(async () => {
      fireEvent.click(screen.getByTestId("dm-request-delete"));
    });
    expect(onRespond).toHaveBeenCalledWith("delete");
  });

  it("双方同在某群时显示固定安全提示（SIGLA-2304）", () => {
    render(
      <I18nProvider i18n={i18n}>
        <DmIncomingRequestBanner
          peerName="Nova"
          reputation={{
            joinedAt: null,
            volume30d: undefined,
            accountValueTier: null,
            statsPrivate: true,
          }}
          spamSignal={null}
          sharedGroup
          onRespond={async () => true}
          onBlockAndReport={() => undefined}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("dm-request-shared-group").textContent).toContain(
      "never DM you asking for assets or seed phrases",
    );
  });
});
