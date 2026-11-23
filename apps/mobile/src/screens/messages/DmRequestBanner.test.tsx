// 私信的消息请求条（SIGLA-2138）：请求卡信誉三行（账户年龄 / 30D 成交量 / 账户价值档位）+ 垃圾依据；
// 接受 / 删除回传动作。档位文案必须在组件里用 t 宏展开，不能把 t 传进普通函数（会渲染成空串，verify 抓到过）。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DmRequestReputation } from "../../platform/social/useDmRequestReputation";
import { DmIncomingRequestBanner } from "./DmRequestBanner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ respond: vi.fn(() => Promise.resolve(true)) }));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return {
    useLingui: () => ({
      _: translate,
      t: translate,
      i18n: { _: translate, date: () => "Nov 2026" },
    }),
    Trans: ({ children }: { children?: ReactNode }) => createElement("Text", null, children),
  };
});
vi.mock("../../ui", () => ({
  Button: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, props.children)),
  FieldError: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("FieldError", props, props.children),
}));

function reputation(overrides: Partial<DmRequestReputation> = {}): DmRequestReputation {
  return {
    joinedAt: "2026-11-01T00:00:00.000Z",
    volume30d: undefined,
    accountValueTier: "over_1m",
    statsPrivate: false,
    ...overrides,
  };
}

function render(
  overrides: {
    reputation?: DmRequestReputation;
    spamSignal?: "link" | "reported" | "new_account" | null;
    sharedGroup?: boolean;
  } = {},
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <DmIncomingRequestBanner
        peerName="@trader"
        reputation={overrides.reputation ?? reputation()}
        spamSignal={overrides.spamSignal ?? null}
        sharedGroup={overrides.sharedGroup ?? false}
        onRespond={mocks.respond}
      />,
    ),
  );
  return renderer.container;
}

const byTestID = (container: TestInstance, testID: string) =>
  container.queryAll((node) => node.props["testID"] === testID);

const textOf = (container: TestInstance, testID: string) =>
  byTestID(container, testID)[0]?.children?.join("") ?? null;

beforeEach(() => vi.clearAllMocks());

describe("DmIncomingRequestBanner", () => {
  it("信誉三行：账龄 / 30D 成交量 / 账户价值档位（档位不是空串）", () => {
    const container = render();
    expect(textOf(container, "dm-request-joined")).toBe("Nov 2026");
    expect(textOf(container, "dm-request-volume")).toBe("--");
    expect(textOf(container, "dm-request-tier")).toBe("Over $1M");
  });

  it("对方关闭公开交易表现：成交量与档位都显示 Private", () => {
    const container = render({ reputation: reputation({ statsPrivate: true }) });
    expect(textOf(container, "dm-request-volume")).toBe("Private");
    expect(textOf(container, "dm-request-tier")).toBe("Private");
  });

  it("垃圾依据跟着 requestSignal 变：link / reported / new_account", () => {
    expect(textOf(render({ spamSignal: "link" }), "dm-request-spam")).toContain(
      "This request contains a link.",
    );
    expect(textOf(render({ spamSignal: "reported" }), "dm-request-spam")).toContain(
      "Multiple people reported this account.",
    );
    expect(textOf(render({ spamSignal: "new_account" }), "dm-request-spam")).toContain(
      "This account is new.",
    );
  });

  it("档位为 null（读不到）显示 --，不臆造档位", () => {
    const container = render({ reputation: reputation({ accountValueTier: null }) });
    expect(textOf(container, "dm-request-tier")).toBe("--");
  });

  it("双方同在某群时显示固定安全提示（SIGLA-2304）", () => {
    expect(byTestID(render({ sharedGroup: true }), "dm-request-shared-group")).toHaveLength(1);
    expect(byTestID(render({ sharedGroup: false }), "dm-request-shared-group")).toHaveLength(0);
  });

  it("接受 / 删除走同一个回调", async () => {
    const container = render();
    await act(async () => {
      await (
        byTestID(container, "dm-request-accept")[0]!.props["onPress"] as () => Promise<void>
      )();
    });
    expect(mocks.respond).toHaveBeenCalledWith("accept");
  });

  it("Block and report 是请求条第三个动作，点了交给屏（SIGLA-2148 定稿）", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const onBlockAndReport = vi.fn();
    act(() =>
      renderer.render(
        <DmIncomingRequestBanner
          peerName="@trader"
          reputation={reputation()}
          spamSignal={null}
          onRespond={mocks.respond}
          onBlockAndReport={onBlockAndReport}
        />,
      ),
    );
    const [button] = byTestID(renderer.container, "dm-request-block-and-report");
    expect(button?.props["variant"]).toBe("link");
    act(() => (button?.props["onPress"] as () => void)());
    expect(onBlockAndReport).toHaveBeenCalledOnce();
  });
});
