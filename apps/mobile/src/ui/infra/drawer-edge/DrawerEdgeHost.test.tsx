// SIGLA-2352：抽屉左边缘手势门的 vitest 实现——不加宿主层、不接手势，子树原样渲染。
// 两端原生那份由 `DrawerEdgeHost.native.test.tsx` 直接 import 守。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { DrawerEdgeHost } from "./DrawerEdgeHost";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("DrawerEdgeHost · vitest 直通", () => {
  it("不加任何宿主层，子树原样渲染", () => {
    const onEdgePan = vi.fn();
    const renderer = createRoot();
    act(() =>
      renderer.render(
        <DrawerEdgeHost enabled onEdgePan={onEdgePan}>
          {createElement("NativeTabs", { testID: "tabs" })}
        </DrawerEdgeHost>,
      ),
    );
    const root = renderer.container;
    expect(root.children).toHaveLength(1);
    expect(root.queryAll((el) => el.props.testID === "tabs")).toHaveLength(1);
    expect(onEdgePan).not.toHaveBeenCalled();
  });
});
