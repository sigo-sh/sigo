/**
 * profileDisplayName —「一个 Polymarket profile 该显示成什么名字」的**共享**判别式
 * （ADR-0065 A-20.3，扩展 ADR-0088 而非推翻）。
 *
 * 同一个上游 profile 系统被两个面各观测到一半占位形态：
 *
 * | 观测面 | 占位形态 | 被谁挡住 |
 * |---|---|---|
 * | comments（752 行） | `displayUsernamePublic === false` 时 `name` 全是 `"Saucewalker22 - 10714"` 形态的系统串 | `dUP` 门 |
 * | holders（721 行） | 🔴 `displayUsernamePublic === **true**` 里 67/659 是 `0x<40hex>-<13位ts>` 的 56 字符机器串 | **`dUP` 门挡不住** |
 *
 * 两处各自维护一份必然漂移 ⇒ 合并成一条，两边各白得对方那一半。两条规则不打架：regex 不匹配
 * comments 的占位形态，而那形态已被 `dUP` 门挡住。
 *
 * ⚠️ **已知代价**：holders 实测有 1/721 行 `dUP === false` 却带着真 handle ⇒ 这个人会被降到假名/地址
 * 档。按上游字段语义用、不按形态猜（ADR-0088），这个个案是收得下的损失。
 *
 * 🔴 **本文件不产出最终展示串**：截几位地址是**格式化**（归壳）、`Anon` 是**文案**（Lingui
 * per-context catalog，归壳）——domain 产出串就等于把那个词从 i18n 里挖走了。
 */
import { stripInvisible } from "./invisibleText";

/**
 * 展示名走到了哪一档。**判别式而不是一个可空串**——四档各有各的排版（handle 与假名同排、地址要截、
 * `Anon` 要翻译），壳拿一个串就只能反过来猜是哪一档。
 */
export type ProfileDisplayName =
  /** 用户自填名且用户愿意公开（`displayUsernamePublic` 为真、剥完非空、且不是机器占位串）。 */
  | { readonly kind: "handle"; readonly value: string }
  /** 系统生成假名（`"Secondary-Lilac"`）。⚠️ 实测 5/752 行缺失 ⇒ **不是无条件档**，缺了要继续往下落。 */
  | { readonly kind: "pseudonym"; readonly value: string }
  /** 只剩地址（**全长**，截几位归壳）。 */
  | { readonly kind: "address"; readonly value: string }
  /** 连地址都没有。文案归壳。 */
  | { readonly kind: "anon" };

/** 判别式的**原料** = 上游 profile 的身份四字段（缺省一律 null/false 由 ACL 边界归一）。 */
export interface ProfileIdentityFields {
  readonly proxyWallet: string | null;
  readonly name: string | null;
  readonly pseudonym: string | null;
  readonly displayUsernamePublic: boolean;
}

/**
 * `name` 的机器占位形态：`0x` + 40 hex + `-` + 时间戳（holders 实测 67 例，`dUP === true`）。
 *
 * 🔴 **只用这一条 regex 判形态，不做地址合法性判断**：实测一例畸形 `name` 是 41 字符伪地址
 * （比合法地址少一位，且与本行 `proxyWallet` 只差末位）——`name` 是自由文本，拿它去解析地址必错。
 */
const MACHINE_PLACEHOLDER_NAME = /^0x[0-9a-fA-F]{40}-\d+$/;

/**
 * 兜底链：`displayUsernamePublic ∧ 剥完非空 ∧ 非机器占位` 的 `name` → `pseudonym` → `proxyWallet` → `anon`。
 *
 * ⚠️ **与官网刻意有差**：官网跳过 `pseudonym` 直接截地址（同一条评论我们印 `Beneficial-Act`、
 * 官网印 `Saucewalker22 - 10714`）。按上游字段语义用、不按形态猜——ADR-0088 显式接受这个差。
 */
export function resolveProfileDisplayName(fields: ProfileIdentityFields): ProfileDisplayName {
  const name = stripInvisible(fields.name);
  // 🔴 门是这个布尔，不是 `name !== ""`——为 false 时那个 name 是系统占位串。
  if (fields.displayUsernamePublic && name !== "" && !MACHINE_PLACEHOLDER_NAME.test(name)) {
    return { kind: "handle", value: name };
  }

  const pseudonym = stripInvisible(fields.pseudonym);
  if (pseudonym !== "") return { kind: "pseudonym", value: pseudonym };

  const proxyWallet = fields.proxyWallet ?? "";
  if (proxyWallet !== "") return { kind: "address", value: proxyWallet };

  return { kind: "anon" };
}
