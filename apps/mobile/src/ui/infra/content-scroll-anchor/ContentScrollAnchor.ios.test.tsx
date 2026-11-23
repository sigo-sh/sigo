// SIGLA-1721：主滚动容器锚的 iOS 实现——原生锚撑满父容器，滚动容器是它唯一的子视图，原生侧沿首子链找得到。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ContentScrollAnchor } from "./ContentScrollAnchor.ios";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock("../../../../modules/sigla-content-scroll/src", () => ({
  ContentScrollAnchorView: "ContentScrollAnchorView",
}));

describe("ContentScrollAnchor · iOS", () => {
  it("原生锚撑满父容器，滚动容器是它唯一的子视图", () => {
    const renderer = createRoot();
    act(() =>
      renderer.render(
        <ContentScrollAnchor>
          {createElement("ScrollView", { testID: "list" })}
        </ContentScrollAnchor>,
      ),
    );
    const anchors = renderer.container.queryAll((el) => el.type === "ContentScrollAnchorView");
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0]!;
    expect(anchor.props.style).toMatchObject({ flex: 1 });
    expect(anchor.children).toHaveLength(1);
    expect(anchor.queryAll((el) => el.props.testID === "list")).toHaveLength(1);
  });
});
