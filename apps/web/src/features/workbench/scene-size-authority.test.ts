import { expect, it } from "vitest";

import { sceneSizeAuthorities } from "./scene-size-authority.ts";

it("同一终端优先焦点窗格，其余按布局顺序；另一终端有自己的权威窗格", () => {
  const pane = (id: string, terminal: string) => ({
    id,
    type: "block" as const,
    content: { terminal },
  });
  const root = {
    id: "split",
    type: "column" as const,
    children: [pane("left", "one"), pane("middle", "two"), pane("right", "one")],
  };
  expect([...sceneSizeAuthorities(root, "right")]).toEqual([
    ["one", "right"],
    ["two", "middle"],
  ]);
  expect([...sceneSizeAuthorities(root, undefined)]).toEqual([
    ["one", "left"],
    ["two", "middle"],
  ]);
});
