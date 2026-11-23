// SIGLA-2352 / SIGLA-2357：抽屉左边缘手势门的原生实现（iOS / Android 共用）——挂原生宿主、`onEdgePan` 走
// Reanimated `useEvent`、`enabled` 透传。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DrawerEdgeHost } from "./DrawerEdgeHost.native";
import type { DrawerEdgePanEvent } from "./drawerEdgeHostProps";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const useEventCalls = vi.hoisted(
  () => [] as { handler: (e: unknown) => void; names: readonly string[]; rebuild: boolean }[],
);

vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock("react-native-reanimated", () => ({
  default: { createAnimatedComponent: (c: unknown) => c },
  useEvent: (handler: (e: unknown) => void, names: readonly string[], rebuild: boolean) => {
    useEventCalls.push({ handler, names, rebuild });
    return { workletEventHandler: handler };
  },
}));
vi.mock("../../../../modules/sigla-drawer-edge/src", () => ({
  DrawerEdgeHostView: "DrawerEdgeHostView",
}));

function render(props: { enabled: boolean; kind?: "edgeStartPan" | "screenEdge" }) {
  const onEdgePan = vi.fn<(e: DrawerEdgePanEvent) => void>();
  const renderer = createRoot();
  act(() =>
    renderer.render(
      <DrawerEdgeHost {...props} onEdgePan={onEdgePan}>
        {createElement("NativeTabs", { testID: "tabs" })}
      </DrawerEdgeHost>,
    ),
  );
  const hosts = renderer.container.queryAll((el) => el.type === "DrawerEdgeHostView");
  return { renderer, hosts, onEdgePan };
}

describe("DrawerEdgeHost · native", () => {
  beforeEach(() => {
    useEventCalls.length = 0;
  });

  it("原生宿主撑满父容器、包住子树", () => {
    const { hosts } = render({ enabled: true });
    expect(hosts).toHaveLength(1);
    const host = hosts[0]!;
    expect(host.props.style).toMatchObject({ flex: 1 });
    expect(host.queryAll((el) => el.props.testID === "tabs")).toHaveLength(1);
  });

  it("enabled 透传，kind 默认自定义 edge-start pan", () => {
    expect(render({ enabled: false }).hosts[0]!.props).toMatchObject({
      enabled: false,
      kind: "edgeStartPan",
    });
    expect(render({ enabled: true, kind: "screenEdge" }).hosts[0]!.props).toMatchObject({
      enabled: true,
      kind: "screenEdge",
    });
  });

  it("onEdgePan 走 useEvent（只听 onEdgePan、每次渲染 rebuild），处理器挂到原生宿主上", () => {
    const { hosts } = render({ enabled: true });
    const call = useEventCalls.at(-1)!;
    expect(call.names).toEqual(["onEdgePan"]);
    expect(call.rebuild).toBe(true);
    expect(hosts[0]!.props.onEdgePan).toEqual({ workletEventHandler: call.handler });
  });

  it("原生状态码解成语义状态，其余事件名丢弃", () => {
    const { onEdgePan } = render({ enabled: true });
    const { handler } = useEventCalls.at(-1)!;
    const frame = { translationX: 12, velocityX: 640, eventName: "topEdgePan" };
    handler({ ...frame, state: 1 });
    handler({ ...frame, state: 2 });
    handler({ ...frame, state: 3 });
    handler({ ...frame, state: 4 });
    handler({ ...frame, state: 2, eventName: "topLayout" });
    expect(onEdgePan.mock.calls.map(([e]) => e.state)).toEqual([
      "began",
      "changed",
      "ended",
      "cancelled",
    ]);
    expect(onEdgePan).toHaveBeenNthCalledWith(1, {
      state: "began",
      translationX: 12,
      velocityX: 640,
    });
  });
});
