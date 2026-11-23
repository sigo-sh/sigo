import { z } from "zod";

const id = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(100);
const version = z.number().int().nonnegative();

const nodeBase = z.object({ id, type: z.string() });
const nodeAppearance = nodeBase.extend({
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
  nodeBase.refine(
    ({ type }) => type !== "block" && type !== "row" && type !== "column",
  ),
]);

const tab = z.looseObject({ id, name: z.string().nullish(), root: nodeSchema });
const space = z.looseObject({
  id,
  name: z.string().nullish(),
  tabs: z.array(tab),
});
const documentShape = z.looseObject({ spaces: z.array(space) });
export type LayoutDocument = z.infer<typeof documentShape>;
const layoutDocumentSchema = z.custom<LayoutDocument>(
  // 验证可识别的结构，写回时保留 core 原有的 JSON 属性。
  (value) => documentShape.safeParse(value).success,
);

export const layoutVersionSchema = z.object({ version });
export const layoutSnapshotSchema = layoutVersionSchema.extend({
  value: layoutDocumentSchema.nullable(),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;

const creationId = z.uuid();
const terminal = id;
const tabTarget = { spaceId: id, tabId: id };
const paneTarget = { ...tabTarget, paneId: id };
export const layoutIntentSchema = z.discriminatedUnion("kind", [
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

export const layoutTargetSchema = z.object({ coreId: id });
export const layoutEditSchema = layoutTargetSchema.extend({
  version,
  intent: layoutIntentSchema,
});
export type LayoutEdit = z.infer<typeof layoutEditSchema>;

export const layoutReceiptSchema = z.object({
  snapshot: layoutSnapshotSchema,
  obsolete: z.boolean(),
});

export function layoutIds(intent: { id: string }) {
  const suffix = intent.id.replaceAll("-", "");
  return {
    spaceId: `sp${suffix}`,
    tabId: `tb${suffix}`,
    paneId: `p${suffix}`,
    groupId: `g${suffix}`,
  };
}
