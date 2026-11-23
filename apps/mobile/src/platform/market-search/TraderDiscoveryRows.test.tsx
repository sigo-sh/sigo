// 搜索空态头像条（SIGLA-2107）：收藏交易员带 ★ 角标。
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { TraderStrip } from "./TraderDiscoveryRows";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../screens/users/UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("../../ui", () => ({
  Blockie: (props: Record<string, unknown>) => createElement("Blockie", props),
  // 假件：按 data 全量渲染 renderItem（官方口径：测试环境默认挂全部 item）。
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    readonly data: readonly unknown[];
    readonly renderItem: (info: { item: unknown; index: number }) => ReactNode;
    readonly keyExtractor: (item: unknown, index: number) => string;
  }) =>
    createElement(
      "FlashList",
      null,
      data.map((item, index) =>
        createElement(Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index })),
      ),
    ),
  Icon: (props: Record<string, unknown>) => createElement("Icon", props),
  SignedText: "SignedText",
}));
vi.mock("../theme/useThemeColors", () => ({
  useThemeColors: () => ({ warning: "warn" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    t: () => "",
    i18n: { _: () => "Open trader" },
  }),
}));

const AVATAR = { kind: "preset", id: "default" } as const;

describe("TraderStrip", () => {
  it("只有收藏交易员带 ★ 角标，其余条目没有", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <TraderStrip
          rows={[
            {
              key: "address:0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09",
              userId: null,
              address: "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09",
              label: "Whale Fund",
              avatar: AVATAR,
              username: null,
              watched: true,
              source: "watched",
            },
            {
              key: "user:u1",
              userId: "u1",
              address: null,
              label: "Leo",
              avatar: AVATAR,
              username: "leo",
              watched: false,
              source: "following",
            },
          ]}
          onSelect={() => undefined}
        />,
      ),
    );

    const stars = renderer.container.queryAll(
      (node) => node.props.testID === "market-search-trader-strip-star",
    );
    expect(stars).toHaveLength(1);
    const icon = renderer.container.queryAll((node) => node.type === "Icon")[0];
    expect(icon?.props).toMatchObject({ name: "star", size: 12, color: "warn" });
    // 匿名地址用地址 identicon，不落回默认剪影。
    const blockie = renderer.container.queryAll((node) => node.type === "Blockie")[0];
    expect(blockie?.props).toMatchObject({
      address: "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09",
      size: 52,
    });

    act(() => renderer.unmount());
  });
});
