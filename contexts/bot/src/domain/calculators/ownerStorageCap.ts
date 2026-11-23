import { z } from "zod";

// 所有者 DO 存储硬上限（ADR-0328 §4）：越线即拒新增写入型工作（聊天 Run、Routine Run、云电脑 / 桌面命令、上传），读、删除、审批结算、
// 所有者设置照常，好让所有者自己腾空间；回到线下自动恢复。单个 DO 的 SQLite 平台上限 10 GB，硬上限的上限 8 GB 写死在代码里。

const MB = 1024 * 1024;

/** 硬上限缺省 6 GB：给压缩事务、迁移与页碎片留余量，离 10 GB 平台上限至少 2 GB。 */
export const DEFAULT_OWNER_STORAGE_HARD_CAP_MB = 6_144;
/** 硬上限的上限（代码写死，KV 调不过它）。 */
export const OWNER_STORAGE_HARD_CAP_MAX_MB = 8_192;

/** KV `BOT_CONFIG.ownerStorage`：`{ v: 1, hardCapMb }`，多余键放过。 */
export const OwnerStorageConfigSchema = z.looseObject({
  v: z.literal(1),
  hardCapMb: z.int().optional(),
});

/**
 * 硬上限（字节）：KV `ownerStorage.hardCapMb`，须满足「告警线 < 硬上限 ≤ 8 GB」；缺键 / 读失败 / 形状不对 / 不过校验 → 缺省 6 GB。
 * `warnBytes` = 现行告警线（KV `computer.ownerStorageWarnMb`，已解析成字节）。
 */
export function ownerStorageHardCapBytesOf(raw: unknown, warnBytes: number): number {
  const parsed = OwnerStorageConfigSchema.safeParse(raw);
  const hardCapMb = parsed.success ? parsed.data.hardCapMb : undefined;
  if (
    hardCapMb === undefined ||
    hardCapMb > OWNER_STORAGE_HARD_CAP_MAX_MB ||
    hardCapMb * MB <= warnBytes
  ) {
    return DEFAULT_OWNER_STORAGE_HARD_CAP_MB * MB;
  }
  return hardCapMb * MB;
}

/** 越线判定：`sql.databaseSize` 严格超过硬上限。 */
export function ownerStorageFull(databaseSizeBytes: number, hardCapBytes: number): boolean {
  return databaseSizeBytes > hardCapBytes;
}
