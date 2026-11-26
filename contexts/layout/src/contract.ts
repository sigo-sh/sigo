import { z } from "zod";

const id = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(100);
const version = z.number().int().nonnegative();

const nodeBase = z.object({ id, type: z.string() });
const nodeAppearance: z.ZodObject<{
  id: z.ZodString;
  type: z.ZodString;
  title: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  size: z.ZodOptional<
    z.ZodNullable<
      z.ZodObject<{
        weight: z.ZodOptional<z.ZodNumber>;
      }>
    >
  >;
}> = nodeBase.extend({
  title: z.string().nullish(),
  size: z.object({ weight: z.number().positive().optional() }).nullish(),
});

export type LayoutNode = z.infer<typeof nodeAppearance> & {
  children?: LayoutNode[] | undefined;
  content?: { terminal?: string | undefined } | null | undefined;
};

const nodeSchema: z.ZodType<LayoutNode> = z.union([
  nodeAppearance.extend({
    type: z.literal("block"),
    content: z.object({ terminal: id.optional() }).nullish(),
  }),
  nodeAppearance.extend({
    type: z.enum(["row", "column"]),
    get children() {
      return z.array(nodeSchema);
    },
  }),
  nodeBase.refine(({ type }) => type !== "block" && type !== "row" && type !== "column"),
]);

const tab = z.looseObject({ id, name: z.string().nullish(), root: nodeSchema });
const space = z.looseObject({
  id,
  name: z.string().nullish(),
  tabs: z.array(tab),
});
const documentShape: z.ZodObject<
  {
    spaces: z.ZodArray<
      z.ZodObject<
        {
          id: z.ZodString;
          name: z.ZodOptional<z.ZodNullable<z.ZodString>>;
          tabs: z.ZodArray<
            z.ZodObject<
              {
                id: z.ZodString;
                name: z.ZodOptional<z.ZodNullable<z.ZodString>>;
                root: z.ZodType<LayoutNode, unknown, z.core.$ZodTypeInternals<LayoutNode>>;
              },
              z.core.$loose
            >
          >;
        },
        z.core.$loose
      >
    >;
  },
  z.core.$loose
> = z.looseObject({ spaces: z.array(space) });
export type LayoutDocument = z.infer<typeof documentShape>;
const layoutDocumentSchema = z.custom<LayoutDocument>(
  // 验证可识别的结构，写回时保留 core 原有的 JSON 属性。
  (value) => documentShape.safeParse(value).success,
);

export const layoutVersionSchema: z.ZodObject<{
  version: z.ZodNumber;
}> = z.object({ version });
export const layoutSnapshotSchema: z.ZodObject<{
  version: z.ZodNumber;
  value: z.ZodNullable<
    z.ZodCustom<
      {
        [x: string]: unknown;
        spaces: {
          [x: string]: unknown;
          id: string;
          tabs: {
            [x: string]: unknown;
            id: string;
            root: LayoutNode;
            name?: string | null | undefined;
          }[];
          name?: string | null | undefined;
        }[];
      },
      {
        [x: string]: unknown;
        spaces: {
          [x: string]: unknown;
          id: string;
          tabs: {
            [x: string]: unknown;
            id: string;
            root: LayoutNode;
            name?: string | null | undefined;
          }[];
          name?: string | null | undefined;
        }[];
      }
    >
  >;
}> = layoutVersionSchema.extend({
  value: layoutDocumentSchema.nullable(),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;

const creationId = z.uuid();
const terminal = id;
const tabTarget = { spaceId: id, tabId: id };
const paneTarget = { ...tabTarget, paneId: id };
export const layoutIntentSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      kind: z.ZodLiteral<"create-space">;
      id: z.ZodUUID;
      name: z.ZodString;
      terminal: z.ZodString;
    }>,
    z.ZodObject<{
      kind: z.ZodLiteral<"create-tab">;
      id: z.ZodUUID;
      spaceId: z.ZodString;
      name: z.ZodString;
      terminal: z.ZodString;
    }>,
    z.ZodObject<{
      id: z.ZodUUID;
      terminal: z.ZodString;
      direction: z.ZodEnum<{
        right: "right";
        down: "down";
      }>;
      paneId: z.ZodString;
      spaceId: z.ZodString;
      tabId: z.ZodString;
      kind: z.ZodLiteral<"split-pane">;
    }>,
    z.ZodObject<{
      paneId: z.ZodString;
      spaceId: z.ZodString;
      tabId: z.ZodString;
      kind: z.ZodLiteral<"close-pane">;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create-space"), id: creationId, name, terminal }),
  z.object({
    kind: z.literal("create-tab"),
    id: creationId,
    spaceId: id,
    name,
    terminal,
  }),
  z.object({
    kind: z.literal("split-pane"),
    ...paneTarget,
    id: creationId,
    terminal,
    direction: z.enum(["right", "down"]),
  }),
  z.object({ kind: z.literal("close-pane"), ...paneTarget }),
]);
export type LayoutIntent = z.infer<typeof layoutIntentSchema>;

export const layoutTargetSchema: z.ZodObject<{
  coreId: z.ZodString;
}> = z.object({ coreId: id });
export const layoutEditSchema: z.ZodObject<{
  coreId: z.ZodString;
  version: z.ZodNumber;
  intent: z.ZodDiscriminatedUnion<
    [
      z.ZodObject<{
        kind: z.ZodLiteral<"create-space">;
        id: z.ZodUUID;
        name: z.ZodString;
        terminal: z.ZodString;
      }>,
      z.ZodObject<{
        kind: z.ZodLiteral<"create-tab">;
        id: z.ZodUUID;
        spaceId: z.ZodString;
        name: z.ZodString;
        terminal: z.ZodString;
      }>,
      z.ZodObject<{
        id: z.ZodUUID;
        terminal: z.ZodString;
        direction: z.ZodEnum<{
          right: "right";
          down: "down";
        }>;
        paneId: z.ZodString;
        spaceId: z.ZodString;
        tabId: z.ZodString;
        kind: z.ZodLiteral<"split-pane">;
      }>,
      z.ZodObject<{
        paneId: z.ZodString;
        spaceId: z.ZodString;
        tabId: z.ZodString;
        kind: z.ZodLiteral<"close-pane">;
      }>,
    ],
    "kind"
  >;
}> = layoutTargetSchema.extend({
  version,
  intent: layoutIntentSchema,
});
export type LayoutEdit = z.infer<typeof layoutEditSchema>;

export const layoutReceiptSchema: z.ZodObject<{
  snapshot: z.ZodObject<{
    version: z.ZodNumber;
    value: z.ZodNullable<
      z.ZodCustom<
        {
          [x: string]: unknown;
          spaces: {
            [x: string]: unknown;
            id: string;
            tabs: {
              [x: string]: unknown;
              id: string;
              root: LayoutNode;
              name?: string | null | undefined;
            }[];
            name?: string | null | undefined;
          }[];
        },
        {
          [x: string]: unknown;
          spaces: {
            [x: string]: unknown;
            id: string;
            tabs: {
              [x: string]: unknown;
              id: string;
              root: LayoutNode;
              name?: string | null | undefined;
            }[];
            name?: string | null | undefined;
          }[];
        }
      >
    >;
  }>;
  obsolete: z.ZodBoolean;
}> = z.object({
  snapshot: layoutSnapshotSchema,
  obsolete: z.boolean(),
});

export interface TerminalSpace {
  spaceId: string;
  /** Space 展示名；布局里没起名时按它在布局里的序号补「Space N」，与侧栏 Spaces 一致。 */
  name: string;
}

function containsTerminal(node: LayoutNode, terminal: string): boolean {
  if (node.type === "row" || node.type === "column")
    return (node.children ?? []).some((child) => containsTerminal(child, terminal));
  return node.type === "block" && node.content?.terminal === terminal;
}

/**
 * 终端所属的 Space：按布局文档顺序取第一个出现的位置。
 * 终端不在任何窗格里（或布局还没读到时）返回 undefined，调用方退回其它副标题。
 */
export function spaceOfTerminal(
  document: LayoutDocument | null | undefined,
  terminal: string,
): TerminalSpace | undefined {
  if (!terminal) return undefined;
  const spaces = document?.spaces ?? [];
  for (const [index, space] of spaces.entries()) {
    if (space.tabs.some(({ root }) => containsTerminal(root, terminal)))
      return { spaceId: space.id, name: space.name?.trim() || `Space ${index + 1}` };
  }
  return undefined;
}

export function layoutIds(intent: { id: string }) {
  const suffix = intent.id.replaceAll("-", "");
  return {
    spaceId: `sp${suffix}`,
    tabId: `tb${suffix}`,
    paneId: `p${suffix}`,
    groupId: `g${suffix}`,
  };
}
