import type { ComputerSpace } from "@sigo/layout/client";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

const { backHandlers } = vi.hoisted(() => ({ backHandlers: [] as (() => boolean)[] }));

vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: vi.fn((_event: string, handler: () => boolean) => {
      backHandlers.push(handler);
      return { remove: vi.fn() };
    }),
  },
  Pressable: "Pressable",
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
}));

vi.mock("../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ accent: "#000", fg: "#000", fgSubtle: "#000" }),
}));

vi.mock("./terminal-tile.tsx", () => ({ TerminalTile: () => null }));

vi.mock("./space-views.ts", () => ({
  spaceTabs: () => [
    {
      id: "tab",
      name: "标签",
      panes: [
        {
          address: "t1",
          label: "终端",
          live: true,
          place: { folder: "sigo", computer: "MacBook Pro" },
        },
      ],
    },
  ],
}));

vi.mock("../ui/index.ts", () => ({
  Callout: "Callout",
  EmptyState: "EmptyState",
  FormScrollView: "FormScrollView",
  Icon: "Icon",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  SkeletonList: "SkeletonList",
}));

import { SpaceDetail } from "./space-detail.tsx";

const directory: TerminalDirectory = {
  environmentId: "env-a",
  name: "MacBook Pro",
  cores: [{ coreId: "core-a", name: "default", terminals: [] }],
};

const space: ComputerSpace = {
  coreId: "core-a",
  spaceId: "sp-main",
  name: "sigo",
  core: undefined,
  nested: false,
};

describe("SpaceDetail", () => {
  it("Android 系统返回先回 Space 列表并消费事件", () => {
    const onBack = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <SpaceDetail
          space={space}
          directory={directory}
          layout={undefined}
          loading={false}
          failed={false}
          active
          onRetry={() => undefined}
          onBack={onBack}
          onOpenTerminal={() => undefined}
        />,
      ),
    );
    const handler = backHandlers.at(-1);
    expect(handler).toBeDefined();
    let consumed = false;
    act(() => {
      consumed = handler?.() ?? false;
    });
    expect(consumed).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });

  it("打开窗格时把 cwd 目录名和电脑名传给终端页", () => {
    const onOpenTerminal = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <SpaceDetail
          space={space}
          directory={directory}
          layout={undefined}
          loading={false}
          failed={false}
          active
          onRetry={() => undefined}
          onBack={() => undefined}
          onOpenTerminal={onOpenTerminal}
        />,
      ),
    );
    const row = renderer.container.queryAll(
      (element) => element.props?.testID === "space-pane-t1-0",
    )[0];
    act(() => row?.props.onPress?.());
    expect(onOpenTerminal).toHaveBeenCalledWith(
      { environmentId: "env-a", coreId: "core-a", address: "t1" },
      "终端",
      { folder: "sigo", computer: "MacBook Pro" },
    );
    act(() => renderer.unmount());
  });

  it("返回控件至少 44pt 高", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <SpaceDetail
          space={space}
          directory={directory}
          layout={undefined}
          loading={false}
          failed={false}
          active
          onRetry={() => undefined}
          onBack={() => undefined}
          onOpenTerminal={() => undefined}
        />,
      ),
    );
    const back = renderer.container.queryAll((element) => element.type === "Pressable")[0];
    const style = Array.isArray(back?.props.style)
      ? Object.assign({}, ...back.props.style)
      : back?.props.style;
    expect(style).toMatchObject({ minHeight: 44 });
    act(() => renderer.unmount());
  });
});
