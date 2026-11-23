import { describe, expect, it } from "vitest";

import { storyLocationOf } from "./storyPath";

describe("storyLocationOf", () => {
  it("metro require.context 与 vite glob 两种 key 推出同一结果", () => {
    const expected = { layer: "primitives", id: "button", title: "Button" };
    expect(storyLocationOf("./primitives/button/Button.gallery.tsx")).toEqual(expected);
    expect(storyLocationOf("../primitives/button/Button.gallery.tsx")).toEqual(expected);
  });

  it("kebab 文件夹 → 路由 id，文件名 → 标题", () => {
    expect(storyLocationOf("./infra/swipe-pager/SwipePager.gallery.tsx")).toEqual({
      layer: "infra",
      id: "swipe-pager",
      title: "SwipePager",
    });
  });

  it("不在「层/组件文件夹/X.gallery.tsx」形状上返回 null", () => {
    expect(storyLocationOf("./gallery-kit/Foo.gallery.tsx")).toBeNull();
    expect(storyLocationOf("./primitives/Button.gallery.tsx")).toBeNull();
    expect(storyLocationOf("./primitives/button/nested/Button.gallery.tsx")).toBeNull();
    expect(storyLocationOf("./primitives/button/Button.tsx")).toBeNull();
  });
});
