import type { LayoutEdit, LayoutIntent } from "@sigo/layout/contract";
import { layoutEditSchema } from "@sigo/layout/contract";
import { editLayout } from "@sigo/layout/server";
import { describe, expect, test } from "vitest";

import { memoryDocuments } from "./memory-documents.ts";

// 布局 server 的标签 intent（close-tab、rename、move-tab）和分隔线 intent（resize-split）：成功写回、
// 版本冲突、目标过期。文档是按 doc.set 语义的内存替身；真实 core 的写回见 tooling/tests/layout-intents.spec.ts。

const pane = (id: string) => ({ id, type: "block", content: { terminal: "t7" } });
const tab = (id: string, name: string) => ({
  id,
  name,
  futureTab: ["keep"],
  root: { id, type: "row", children: [pane(`p-${id}`)] },
});
const seed = {
  spaces: [
    {
      id: "sp-a",
      name: "sigo",
      folder: "",
      futureSpace: true,
      tabs: [tab("tb-1", "收尾"), tab("tb-2", "排查"), tab("tb-3", "Review")],
    },
    { id: "sp-b", name: "berth", folder: "", tabs: [tab("tb-only", "唯一")] },
  ],
  futureLayout: { keep: true },
};

function edit(version: number, intent: LayoutIntent): LayoutEdit {
  // 经线上 schema 解析，和 Companion 收到的请求体一样。
  return layoutEditSchema.parse({ coreId: "core", version, intent });
}

// 断言里按路径取未知字段。
type Loose = any;

describe("标签 intent", () => {
  const setup = () => {
    const layout = memoryDocuments(seed);
    const value = (): Loose => layout.current().value;
    const tabIds = (spaceIndex = 0) =>
      (value().spaces[spaceIndex]?.tabs ?? []).map(({ id }: { id: string }) => id);
    return { ...layout, value, tabIds };
  };

  test("rename 改 Space 名和标签名，保留未知字段；同名不写", async () => {
    const { documents, current, value } = setup();
    expect(
      await editLayout(
        documents,
        edit(1, { kind: "rename", spaceId: "sp-a", name: "  herdbeat " }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(
      await editLayout(
        documents,
        edit(2, { kind: "rename", spaceId: "sp-a", tabId: "tb-2", name: "白屏排查" }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(current().version).toBe(3);
    expect(value().futureLayout).toEqual({ keep: true });
    expect(value().spaces[0]).toMatchObject({ name: "herdbeat", futureSpace: true });
    expect(value().spaces[0].tabs[1]).toEqual(tab("tb-2", "白屏排查"));
    expect(value().spaces[0].tabs[0]).toEqual(tab("tb-1", "收尾"));

    expect(
      await editLayout(
        documents,
        edit(3, { kind: "rename", spaceId: "sp-a", tabId: "tb-2", name: "白屏排查" }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(current().version).toBe(3);

    // 清空名称（SIGO-197）：写回空名，展示层恢复按目录自动命名。
    expect(
      await editLayout(documents, edit(3, { kind: "rename", spaceId: "sp-a", name: "  " })),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 4 } });
    expect(value().spaces[0]).toMatchObject({ name: "" });
  });

  test("move-tab 在同一 Space 内排序，越界放到最后", async () => {
    const { documents, tabIds, value } = setup();
    expect(
      await editLayout(
        documents,
        edit(1, { kind: "move-tab", spaceId: "sp-a", tabId: "tb-3", index: 0 }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(tabIds()).toEqual(["tb-3", "tb-1", "tb-2"]);
    expect(
      await editLayout(
        documents,
        edit(2, { kind: "move-tab", spaceId: "sp-a", tabId: "tb-3", index: 99 }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);
    expect(value().spaces[0].tabs[2]).toEqual(tab("tb-3", "Review"));
  });

  test("close-tab 关掉标签；Space 的最后一个标签关掉后 Space 一并去掉", async () => {
    const { documents, tabIds, value } = setup();
    expect(
      await editLayout(documents, edit(1, { kind: "close-tab", spaceId: "sp-a", tabId: "tb-2" })),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(tabIds()).toEqual(["tb-1", "tb-3"]);
    expect(
      await editLayout(
        documents,
        edit(2, { kind: "close-tab", spaceId: "sp-b", tabId: "tb-only" }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(value().spaces.map(({ id }: { id: string }) => id)).toEqual(["sp-a"]);
    expect(value().futureLayout).toEqual({ keep: true });
  });

  test("版本落后或读写之间被别的设备改动时返回冲突和当前快照，不写入", async () => {
    const { documents, beforeWrite, tabIds, value, current } = setup();
    const intents: LayoutIntent[] = [
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-1" },
      { kind: "rename", spaceId: "sp-a", tabId: "tb-1", name: "改名" },
      { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: 2 },
    ];
    // 另一台设备先把文档推到版本 2。
    expect(
      await editLayout(documents, edit(1, { kind: "rename", spaceId: "sp-b", name: "berth-2" })),
    ).toMatchObject({ kind: "settled", snapshot: { version: 2 } });
    for (const intent of intents) {
      const stale = await editLayout(documents, edit(1, intent));
      expect(stale.kind).toBe("conflict");
      expect(stale.snapshot.version).toBe(2);
      expect(stale.snapshot.value?.spaces[1]?.name).toBe("berth-2");
    }
    expect(tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);

    // 读到最新版本后、写入前，别的设备又写了一次：写入被拒，返回最新快照。
    for (const intent of intents) {
      const version = current().version;
      beforeWrite.push((value) => value);
      const result = await editLayout(documents, edit(version, intent));
      expect(result.kind).toBe("conflict");
      expect(result.snapshot.version).toBe(version + 1);
    }
    expect(tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);
    expect(value().spaces[0].tabs[0].name).toBe("收尾");
  });

  test("目标标签或 Space 已不在时标为过期，不写入", async () => {
    const { documents, current } = setup();
    const gone: LayoutIntent[] = [
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-gone" },
      { kind: "rename", spaceId: "sp-a", tabId: "tb-gone", name: "改名" },
      { kind: "rename", spaceId: "sp-gone", name: "改名" },
      { kind: "move-tab", spaceId: "sp-a", tabId: "tb-gone", index: 0 },
      { kind: "move-tab", spaceId: "sp-gone", tabId: "tb-1", index: 0 },
    ];
    for (const intent of gone)
      expect(await editLayout(documents, edit(1, intent))).toMatchObject({
        kind: "settled",
        obsolete: true,
        snapshot: { version: 1 },
      });
    // 别的设备先关掉标签：这台设备按新版本发的重命名、排序都过期。
    await editLayout(documents, edit(1, { kind: "close-tab", spaceId: "sp-a", tabId: "tb-2" }));
    for (const intent of [
      { kind: "rename", spaceId: "sp-a", tabId: "tb-2", name: "改名" },
      { kind: "move-tab", spaceId: "sp-a", tabId: "tb-2", index: 0 },
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-2" },
    ] satisfies LayoutIntent[])
      expect(await editLayout(documents, edit(2, intent))).toMatchObject({
        kind: "settled",
        obsolete: true,
        snapshot: { version: 2 },
      });
    expect(current().version).toBe(2);
  });
});

// 一个标签：左边一格，右边上下两格（嵌套 column）。权重和 size 里的未知字段要原样保留。
const splitSeed = {
  spaces: [
    {
      id: "sp-s",
      name: "split",
      folder: "",
      tabs: [
        {
          id: "tb-s",
          name: "Main",
          root: {
            id: "tb-s",
            type: "row",
            children: [
              { ...pane("p-left"), size: { weight: 1, futureSize: "keep" } },
              {
                id: "g-right",
                type: "column",
                futureGroup: 1,
                children: [pane("p-top"), pane("p-bottom")],
              },
            ],
          },
        },
      ],
    },
  ],
};
const resize = (
  splitId: string,
  sizes: [string, number][],
  target: { spaceId?: string; tabId?: string } = {},
): LayoutIntent => ({
  kind: "resize-split",
  spaceId: target.spaceId ?? "sp-s",
  tabId: target.tabId ?? "tb-s",
  splitId,
  sizes: sizes.map(([id, weight]) => ({ id, weight })),
});

describe("分隔线 intent", () => {
  const setup = () => {
    const layout = memoryDocuments(splitSeed);
    const tabRoot = (): Loose => (layout.current().value as Loose).spaces[0].tabs[0].root;
    return { ...layout, tabRoot };
  };

  test("resize-split 写回一组子节点的权重，保留其它字段；权重没变时不写", async () => {
    const { documents, tabRoot, current } = setup();
    expect(
      await editLayout(
        documents,
        edit(
          1,
          resize("tb-s", [
            ["p-left", 1.5],
            ["g-right", 0.5],
          ]),
        ),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    // 嵌套的 column 单独调整，不动外层。
    const nested = resize("g-right", [
      ["p-top", 0.25],
      ["p-bottom", 1.75],
    ]);
    expect(await editLayout(documents, edit(2, nested))).toMatchObject({
      kind: "settled",
      obsolete: false,
      snapshot: { version: 3 },
    });
    expect(tabRoot()).toEqual({
      id: "tb-s",
      type: "row",
      children: [
        { ...pane("p-left"), size: { weight: 1.5, futureSize: "keep" } },
        {
          id: "g-right",
          type: "column",
          futureGroup: 1,
          size: { weight: 0.5 },
          children: [
            { ...pane("p-top"), size: { weight: 0.25 } },
            { ...pane("p-bottom"), size: { weight: 1.75 } },
          ],
        },
      ],
    });
    expect(await editLayout(documents, edit(3, nested))).toMatchObject({
      kind: "settled",
      obsolete: false,
      snapshot: { version: 3 },
    });
    expect(current().version).toBe(3);
  });

  test("版本落后或读写之间被别的设备改动时返回冲突和当前快照，不写入", async () => {
    const { documents, beforeWrite, tabRoot } = setup();
    const intent = resize("tb-s", [
      ["p-left", 3],
      ["g-right", 1],
    ]);
    // 另一台设备先把这组拖成 1:3。
    await editLayout(
      documents,
      edit(
        1,
        resize("tb-s", [
          ["p-left", 1],
          ["g-right", 3],
        ]),
      ),
    );
    const stale = await editLayout(documents, edit(1, intent));
    expect(stale.kind).toBe("conflict");
    expect(stale.snapshot.version).toBe(2);
    expect(stale.snapshot.value?.spaces[0]?.tabs[0]?.root.children?.[1]?.size).toEqual({
      weight: 3,
    });

    // 读到版本 2 后、写入前，别的设备又写了一次：写入被拒，返回最新快照。
    beforeWrite.push((value) => value);
    const result = await editLayout(documents, edit(2, intent));
    expect(result.kind).toBe("conflict");
    expect(result.snapshot.version).toBe(3);
    expect(tabRoot().children.map(({ size }: { size?: unknown }) => size)).toEqual([
      { weight: 1, futureSize: "keep" },
      { weight: 3 },
    ]);
  });

  test("目标分组不在或子节点对不上时标为过期，不写入", async () => {
    const { documents, current } = setup();
    const sizes: [string, number][] = [
      ["p-left", 2],
      ["g-right", 1],
    ];
    for (const intent of [
      resize("g-gone", sizes),
      resize("tb-s", sizes, { tabId: "tb-gone" }),
      resize("tb-s", sizes, { spaceId: "sp-gone" }),
      // 窗格不是分组。
      resize("p-left", sizes),
      // 子节点顺序、数量和起拖时不同（别的设备拆分、关闭或换了位置）。
      resize("tb-s", [
        ["g-right", 1],
        ["p-left", 2],
      ]),
      resize("tb-s", [...sizes, ["p-new", 1]]),
      resize("g-right", [
        ["p-top", 1],
        ["p-gone", 1],
      ]),
    ])
      expect(await editLayout(documents, edit(1, intent))).toMatchObject({
        kind: "settled",
        obsolete: true,
        snapshot: { version: 1 },
      });
    expect(current().version).toBe(1);
  });
});

test("线上 schema 拒绝负序号、缺目标的标签 intent 和非法权重；空名字表示恢复自动命名（SIGO-197）", () => {
  const split = { kind: "resize-split", spaceId: "sp-a", tabId: "tb-1", splitId: "tb-1" };
  for (const intent of [
    { kind: "rename", spaceId: "sp-a", tabId: "", name: "x" },
    { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: -1 },
    { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: 0.5 },
    { kind: "close-tab", spaceId: "sp-a" },
    { kind: "reorder-spaces", order: [""] },
    { ...split, sizes: [] },
    {
      ...split,
      sizes: [
        { id: "a", weight: 0 },
        { id: "b", weight: 1 },
      ],
    },
    {
      ...split,
      sizes: [
        { id: "a", weight: Number.POSITIVE_INFINITY },
        { id: "b", weight: 1 },
      ],
    },
    { kind: "resize-split", spaceId: "sp-a", tabId: "tb-1", sizes: [] },
  ])
    expect({
      intent,
      accepted: layoutEditSchema.safeParse({ coreId: "core", version: 1, intent }).success,
    }).toEqual({ intent, accepted: false });
});

describe("Space 顺序 intent（SIGO-198）", () => {
  const space = (id: string) => ({ id, name: id, folder: "", tabs: [] });
  const orderSeed = {
    spaces: [space("sp-main"), space("sp-wt"), space("sp-note")],
    futureLayout: { keep: true },
  };
  const ids = (value: Loose) => value.spaces.map(({ id }: { id: string }) => id);

  test("reorder-spaces 按给定顺序重排，保留未知字段；顺序相同不写", async () => {
    const memory = memoryDocuments(orderSeed);
    expect(
      await editLayout(
        memory.documents,
        edit(1, { kind: "reorder-spaces", order: ["sp-note", "sp-main", "sp-wt"] }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(ids(memory.current().value)).toEqual(["sp-note", "sp-main", "sp-wt"]);
    expect(memory.current().value.futureLayout).toEqual({ keep: true });

    expect(
      await editLayout(
        memory.documents,
        edit(2, { kind: "reorder-spaces", order: ["sp-note", "sp-main", "sp-wt"] }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(memory.current().version).toBe(2);
  });

  test("id 集合和文档对不上（少一个、多一个、重复）时按过期处理，不写", async () => {
    const memory = memoryDocuments(orderSeed);
    for (const order of [
      ["sp-note", "sp-main"],
      ["sp-note", "sp-main", "sp-wt", "sp-extra"],
      ["sp-note", "sp-note", "sp-main"],
    ])
      expect(
        await editLayout(memory.documents, edit(1, { kind: "reorder-spaces", order })),
      ).toMatchObject({ kind: "settled", obsolete: true, snapshot: { version: 1 } });
    expect(memory.current().version).toBe(1);
    expect(ids(memory.current().value)).toEqual(["sp-main", "sp-wt", "sp-note"]);
  });
});
