/**
 * mapHolder — Data API `/holders` 线格式 → domain `PredictionHolder` 的**防腐边界 mapper**
 * （ACL，ADR-0065 Addendum 6 + A-20）。
 *
 * 🔴🔴 **`amount` 是 shares、已是人类刻度，绝不 ÷1e6 —— 与同包的 comments 相反。**
 * comments 那边 `positionSize` 确实要 `shiftedBy(-6)`（`mapComment.ts`），本面**不要**。实测用同域
 * `/positions.size` 逐位对拍钉死：`amount: 1062123.994814` ≡ `size: 1062123.9948`。再除一次会把
 * **106 万份印成 1.06 份**。看到这行的下一个人：别「顺手对齐 comments」。
 *
 * 边界在此处一次性完成三件事，下游永不再碰：
 * 1. `amount` → BigNumber（`safeBN`，NaN / 缺省兜 0；🔴 JSON 类型在 int `1400` / float `81.302793`
 *    间摇摆 ⇒ **在边界一次性进 BigNumber，此后不再落回 `number`**，金融算术硬规则。同 `mapComment`
 *    对 `positionSize` 的分工——只是那边要 `shiftedBy(-6)`，这边**不要**）。
 * 2. 空串 `profileImage` → `null`（实测 80% 为空）——防空串 src 泄漏到 `<img>`（同 `mapPosition`）。
 * 3. 顶层 `null` → `[]`（🔴 **本端点的常态返回形态之一**：`limit=0` / 不存在的 conditionId /
 *    `minBalance` 过高都返顶层 JSON `null`，不是 `[]`、不是 404 ⇒ 不兜底就直接 `.map()` 崩）。
 *
 * React-free（infrastructure 层铁律）。
 */
import { safeBN } from "@sigla/shared-kernel";

import {
  projectPredictionHolder,
  type PredictionHolder,
  type PredictionHolderGroup,
} from "../../domain/entities/PredictionHolder";
import type { DataApiHolderDto, DataApiHolderGroupDto } from "./dataApiDto";

export function mapHolder(dto: DataApiHolderDto): PredictionHolder {
  return projectPredictionHolder({
    proxyWallet: dto.proxyWallet ?? null,
    name: dto.name ?? null,
    pseudonym: dto.pseudonym ?? null,
    // 门是这个布尔本身（判别式的 docblock 讲了为什么）；缺省按「不公开」兜底。
    displayUsernamePublic: dto.displayUsernamePublic ?? false,
    // `||` 而非 `??`：空串视为「无图」→ null → 壳出首字母兜底。
    avatarUrl: dto.profileImage || null,
    shares: safeBN(dto.amount),
  });
}

/**
 * 顶层响应 → 组数组。**缺 `token` 的组丢弃**——`token` 是定侧的唯一键，缺了这组就无处可落
 * （落到任一列都是猜）。
 */
export function mapHolderGroups(
  dtos: readonly DataApiHolderGroupDto[] | null | undefined,
): PredictionHolderGroup[] {
  return (dtos ?? []).flatMap((group) =>
    group.token ? [{ tokenId: group.token, holders: (group.holders ?? []).map(mapHolder) }] : [],
  );
}
