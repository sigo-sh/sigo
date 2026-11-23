import { z } from "zod";

// 发布闸（ADR-0291 §3.6 / ADR-0298 §3，PRD「发布闸」，SIGLA-2402）：KV `BOT_CONFIG.connectors.releaseGates.<connectorId>`。
// - 带闸 connector（清单 `releaseGated: true`，v1 只有 `gmail`）缺省 `closed`；其余缺省 `open`。
// - 闸关：Add 列表不出现、`authorize` 404、已有连接的 tool 不暴露也不执行（读、建卡、批准后执行都拒）。
// - 同一个键兼作任一 connector 的紧急关停：首发 connector 写 `closed` 即关。
// - 非生产环境（staging / 本地）允许按所有者 id 白名单放行内部测试账号：`{ "state": "closed", "allowOwners": ["<ownerId>", …] }`；
//   生产忽略白名单（闸关就是关，开放只能写 `open`）。
// 每个条目单独解析：某个条目写坏只影响它自己，按 `closed`（运维写了这个键就是想动它，宁关）；整个 `releaseGates` 不是对象 = 没写。

const OWNER_ID = z.uuid();

const GateEntrySchema = z.union([
  z.enum(["open", "closed"]),
  z.strictObject({
    state: z.literal("closed"),
    allowOwners: z.array(OWNER_ID).max(200),
  }),
]);

export type ReleaseGateEntry = z.output<typeof GateEntrySchema>;

export interface ReleaseGates {
  /** 这个 connector 对这个所有者开没开。`gated` = 清单带闸（没写条目时缺省关）。 */
  isOpen(connectorId: string, gated: boolean, ownerId: string): boolean;
}

/** `connectors` 配置 → 发布闸。`honorAllowlist` = 本环境认所有者白名单（非生产）。读失败 / 缺键按缺省。 */
export function releaseGatesOf(
  raw: unknown,
  options: { readonly honorAllowlist: boolean },
): ReleaseGates {
  const table =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)["releaseGates"]
      : undefined;
  const entries: Readonly<Record<string, unknown>> =
    typeof table === "object" && table !== null && !Array.isArray(table)
      ? (table as Record<string, unknown>)
      : {};
  return {
    isOpen: (connectorId, gated, ownerId) => {
      if (!Object.hasOwn(entries, connectorId)) return !gated;
      const parsed = GateEntrySchema.safeParse(entries[connectorId]);
      if (!parsed.success) return false;
      const entry = parsed.data;
      if (entry === "open") return true;
      if (entry === "closed") return false;
      return options.honorAllowlist && entry.allowOwners.includes(ownerId);
    },
  };
}

/** 对这个所有者关着的 connector id（tool 暴露与执行按它过滤）。 */
export function closedConnectorsOf(
  gates: ReleaseGates,
  manifests: readonly { readonly id: string; readonly releaseGated?: boolean }[],
  ownerId: string,
): ReadonlySet<string> {
  return new Set(
    manifests
      .filter((manifest) => !gates.isOpen(manifest.id, manifest.releaseGated === true, ownerId))
      .map((manifest) => manifest.id),
  );
}
