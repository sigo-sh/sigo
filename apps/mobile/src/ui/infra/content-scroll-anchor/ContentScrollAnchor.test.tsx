// SIGLA-1721：主滚动容器锚的 Android / vitest 实现——不加宿主层，滚动容器原样渲染。iOS 那份由
// `ContentScrollAnchor.ios.test.tsx` 直接 import 守。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it } from "vitest";

import { ContentScrollAnchor } from "./ContentScrollAnchor";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("ContentScrollAnchor · Android", () => {
  it("不加任何宿主层，滚动容器原样渲染", () => {
    const renderer = createRoot();
    act(() =>
      renderer.render(
        <ContentScrollAnchor>
          {createElement("ScrollView", { testID: "list" })}
        </ContentScrollAnchor>,
      ),
    );
    const root = renderer.container;
    expect(root.children).toHaveLength(1);
    expect(root.queryAll((el) => el.props.testID === "list")).toHaveLength(1);
  });
});
