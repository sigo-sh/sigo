import type { OwnerStatus } from "../value-objects/enums";

/** 所有者（单行）：键 = users 的 `user_id`；master 地址是属性，读 HL 用（SIGLA-1617）。 */
export interface Owner {
  readonly userId: string;
  readonly masterAddress: string;
  readonly status: OwnerStatus;
  readonly statusChangedAt: string;
  readonly lastConnectedAt: string | null;
  /** 非活跃起 +180 天；回到 active 置 null（SIGLA-1624）。 */
  readonly purgeAt: string | null;
  readonly createdAt: string;
}

/**
 * 所有者此刻挂不挂 schedule（定时 Routine / 检查节拍）：只有活跃的挂，停用 / 休眠撤掉全部（SIGLA-1664）。还没有 owner 行 = 尚未
 * 定状态，按活跃。
 */
export function ownerSchedulable(owner: Pick<Owner, "status"> | null): boolean {
  return owner === null || owner.status === "active";
}
