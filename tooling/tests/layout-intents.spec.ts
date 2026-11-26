// 布局 server 的标签 intent（close-tab、rename、move-tab）和分隔线 intent（resize-split）接 core 文档：成功写回、版本冲突、目标过期。
// 设了 SIGO_TEST_HC 时连隔离的真实 core（临时 HOME/XDG、显式 HC_SOCKET），否则用协议夹具的同一份文档语义。
import { mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import { expect, test } from "@playwright/test";

import type { LayoutEdit, LayoutIntent } from "../../contexts/layout/src/contract.ts";
import { layoutEditSchema } from "../../contexts/layout/src/contract.ts";
import { editLayout, type CoreDocuments } from "../../contexts/layout/src/server.ts";
import { layoutRpc, startCore } from "./core-fixture.ts";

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

/** CoreDocuments 直接走 core 的 doc.get / doc.set；`beforeWrite` 用来在读写之间插入别的设备的写入。 */
function coreDocuments(socketPath: string, beforeWrite?: () => Promise<void>): CoreDocuments {
  return {
    read: async (name) => {
      expect(name).toBe("herdr-app");
      return (await layoutRpc(socketPath, "doc.get")).result;
    },
    write: async (name, version, value) => {
      expect(name).toBe("herdr-app");
      await beforeWrite?.();
      const reply = await layoutRpc(socketPath, "doc.set", { version, value });
      if (reply.error?.data?.kind === "conflict") return { kind: "conflict" };
      return { kind: "result", value: reply.result };
    },
  };
}

function edit(version: number, intent: LayoutIntent): LayoutEdit {
  // 经线上 schema 解析，和 Companion 收到的请求体一样。
  return layoutEditSchema.parse({ coreId: "core", version, intent });
}

test.describe("布局标签 intent 接 core 文档", () => {
  let root: string;
  let core: Awaited<ReturnType<typeof startCore>>;
  const document = async () => (await layoutRpc(core.socketPath, "doc.get")).result;
  const tabIds = async (spaceIndex = 0) =>
    ((await document()).value.spaces[spaceIndex]?.tabs ?? []).map(({ id }: { id: string }) => id);

  test.beforeEach(async () => {
    root = mkdtempSync("/tmp/hb-tabs-");
    core = await startCore(join(root, basename(root)), "tabs-probe");
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 0, value: seed })).result,
    ).toEqual({ version: 1 });
  });

  test.afterEach(async () => {
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rename 改 Space 名和标签名，保留未知字段", async () => {
    const documents = coreDocuments(core.socketPath);
    const space = await editLayout(
      documents,
      edit(1, { kind: "rename", spaceId: "sp-a", name: "  herdbeat " }),
    );
    expect(space).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    const renamed = await editLayout(
      documents,
      edit(2, { kind: "rename", spaceId: "sp-a", tabId: "tb-2", name: "白屏排查" }),
    );
    expect(renamed).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    const { version, value } = await document();
    expect(version).toBe(3);
    expect(value.futureLayout).toEqual({ keep: true });
    expect(value.spaces[0]).toMatchObject({ name: "herdbeat", futureSpace: true });
    expect(value.spaces[0].tabs[1]).toEqual({ ...tab("tb-2", "白屏排查") });
    expect(value.spaces[0].tabs[0]).toEqual(tab("tb-1", "收尾"));

    // 同名不写：版本不动。
    const same = await editLayout(
      documents,
      edit(3, { kind: "rename", spaceId: "sp-a", tabId: "tb-2", name: "白屏排查" }),
    );
    expect(same).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect((await document()).version).toBe(3);
  });

  test("move-tab 在同一 Space 内排序，越界放到最后", async () => {
    const documents = coreDocuments(core.socketPath);
    expect(
      await editLayout(
        documents,
        edit(1, { kind: "move-tab", spaceId: "sp-a", tabId: "tb-3", index: 0 }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(await tabIds()).toEqual(["tb-3", "tb-1", "tb-2"]);
    expect(
      await editLayout(
        documents,
        edit(2, { kind: "move-tab", spaceId: "sp-a", tabId: "tb-3", index: 99 }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(await tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);
    expect((await document()).value.spaces[0].tabs[2]).toEqual(tab("tb-3", "Review"));
  });

  test("close-tab 关掉标签；Space 的最后一个标签关掉后 Space 一并去掉", async () => {
    const documents = coreDocuments(core.socketPath);
    expect(
      await editLayout(documents, edit(1, { kind: "close-tab", spaceId: "sp-a", tabId: "tb-2" })),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(await tabIds()).toEqual(["tb-1", "tb-3"]);
    expect(
      await editLayout(
        documents,
        edit(2, { kind: "close-tab", spaceId: "sp-b", tabId: "tb-only" }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    const { value } = await document();
    expect(value.spaces.map(({ id }: { id: string }) => id)).toEqual(["sp-a"]);
    expect(value.futureLayout).toEqual({ keep: true });
  });

  test("版本落后或读写之间被别的设备改动时返回冲突和当前快照，不写入", async () => {
    const intents: LayoutIntent[] = [
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-1" },
      { kind: "rename", spaceId: "sp-a", tabId: "tb-1", name: "改名" },
      { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: 2 },
    ];
    // 另一台设备先把文档推到版本 2。
    const other = await editLayout(
      coreDocuments(core.socketPath),
      edit(1, { kind: "rename", spaceId: "sp-b", name: "berth-2" }),
    );
    expect(other).toMatchObject({ kind: "settled", snapshot: { version: 2 } });
    for (const intent of intents) {
      const stale = await editLayout(coreDocuments(core.socketPath), edit(1, intent));
      expect(stale.kind).toBe("conflict");
      expect(stale.snapshot.version).toBe(2);
      expect(stale.snapshot.value?.spaces[1]?.name).toBe("berth-2");
    }
    expect(await tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);

    // 读到版本 2 后、写入前，别的设备又写了一次：core 拒绝 doc.set，返回最新快照。
    let version = 2;
    for (const intent of intents) {
      const racing = coreDocuments(core.socketPath, async () => {
        const reply = await layoutRpc(core.socketPath, "doc.set", {
          version,
          value: (await document()).value,
        });
        version = reply.result.version;
      });
      const result = await editLayout(racing, edit(version, intent));
      expect(result.kind).toBe("conflict");
      expect(result.snapshot.version).toBe(version);
    }
    expect(await tabIds()).toEqual(["tb-1", "tb-2", "tb-3"]);
    expect((await document()).value.spaces[0].tabs[0].name).toBe("收尾");
  });

  test("目标标签或 Space 已不在时标为过期，不写入", async () => {
    const documents = coreDocuments(core.socketPath);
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
    expect((await document()).version).toBe(2);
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

test.describe("布局分隔线 intent 接 core 文档", () => {
  let root: string;
  let core: Awaited<ReturnType<typeof startCore>>;
  const document = async () => (await layoutRpc(core.socketPath, "doc.get")).result;
  const tabRoot = async () => (await document()).value.spaces[0].tabs[0].root;

  test.beforeEach(async () => {
    root = mkdtempSync("/tmp/hb-split-");
    core = await startCore(join(root, basename(root)), "split-probe");
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 0, value: splitSeed })).result,
    ).toEqual({ version: 1 });
  });

  test.afterEach(async () => {
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("resize-split 写回一组子节点的权重，保留其它字段；权重没变时不写", async () => {
    const documents = coreDocuments(core.socketPath);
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
    expect(
      await editLayout(
        documents,
        edit(
          2,
          resize("g-right", [
            ["p-top", 0.25],
            ["p-bottom", 1.75],
          ]),
        ),
      ),
    ).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(await tabRoot()).toEqual({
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

    const same = await editLayout(
      documents,
      edit(
        3,
        resize("g-right", [
          ["p-top", 0.25],
          ["p-bottom", 1.75],
        ]),
      ),
    );
    expect(same).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect((await document()).version).toBe(3);
  });

  test("版本落后或读写之间被别的设备改动时返回冲突和当前快照，不写入", async () => {
    const intent = resize("tb-s", [
      ["p-left", 3],
      ["g-right", 1],
    ]);
    // 另一台设备先把这组拖成 1:3。
    await editLayout(
      coreDocuments(core.socketPath),
      edit(
        1,
        resize("tb-s", [
          ["p-left", 1],
          ["g-right", 3],
        ]),
      ),
    );
    const stale = await editLayout(coreDocuments(core.socketPath), edit(1, intent));
    expect(stale.kind).toBe("conflict");
    expect(stale.snapshot.version).toBe(2);
    expect(stale.snapshot.value?.spaces[0]?.tabs[0]?.root.children?.[1]?.size).toEqual({
      weight: 3,
    });

    // 读到版本 2 后、写入前，别的设备又写了一次：core 拒绝 doc.set，返回最新快照。
    const racing = coreDocuments(core.socketPath, async () => {
      await layoutRpc(core.socketPath, "doc.set", { version: 2, value: (await document()).value });
    });
    const result = await editLayout(racing, edit(2, intent));
    expect(result.kind).toBe("conflict");
    expect(result.snapshot.version).toBe(3);
    expect((await tabRoot()).children.map(({ size }: { size?: unknown }) => size)).toEqual([
      { weight: 1, futureSize: "keep" },
      { weight: 3 },
    ]);
  });

  test("目标分组不在或子节点对不上时标为过期，不写入", async () => {
    const documents = coreDocuments(core.socketPath);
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
    expect((await document()).version).toBe(1);
  });
});

test("线上 schema 拒绝空名字、负序号、缺目标的标签 intent 和非法权重", () => {
  for (const intent of [
    { kind: "rename", spaceId: "sp-a", name: "   " },
    { kind: "rename", spaceId: "sp-a", tabId: "", name: "x" },
    { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: -1 },
    { kind: "move-tab", spaceId: "sp-a", tabId: "tb-1", index: 0.5 },
    { kind: "close-tab", spaceId: "sp-a" },
    { kind: "resize-split", spaceId: "sp-a", tabId: "tb-1", splitId: "tb-1", sizes: [] },
    {
      kind: "resize-split",
      spaceId: "sp-a",
      tabId: "tb-1",
      splitId: "tb-1",
      sizes: [
        { id: "a", weight: 0 },
        { id: "b", weight: 1 },
      ],
    },
    {
      kind: "resize-split",
      spaceId: "sp-a",
      tabId: "tb-1",
      splitId: "tb-1",
      sizes: [
        { id: "a", weight: Number.POSITIVE_INFINITY },
        { id: "b", weight: 1 },
      ],
    },
    { kind: "resize-split", spaceId: "sp-a", tabId: "tb-1", sizes: [] },
  ])
    expect(
      layoutEditSchema.safeParse({ coreId: "core", version: 1, intent }).success,
      JSON.stringify(intent),
    ).toBe(false);
});
