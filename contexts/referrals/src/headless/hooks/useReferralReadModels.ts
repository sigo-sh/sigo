/**
 * Referral 壳读模型 hook：两张表排序态、码输入受控值。`/join` 落地态、分成比例、`setReferrer` 拒绝分类是纯函数，
 * 经 `/shell` 给壳；公式与判定留在 domain / application（ADR-0009、ADR-0323 §5）。
 */
import { useState } from "react";

import {
  DEFAULT_LEGACY_REWARD_ROW_SORT,
  DEFAULT_REFERRAL_ROW_SORT,
  nextReferralSort,
  sortLegacyRewardRows,
  sortReferralRows,
  type LegacyRewardRowSort,
  type LegacyRewardRowSortKey,
  type ReferralRowSort,
  type ReferralRowSortKey,
} from "../../application/referralSort";
import type { LegacyRewardRow, ReferralOverview, ReferralRow } from "../../domain/Referral";
import { nextReferralCodeInput } from "../../domain/referralCode";

export interface ReferralTables {
  readonly referralSort: ReferralRowSort;
  readonly legacySort: LegacyRewardRowSort;
  /** Referrals 表（仅 `ready` 阶段有行），按当前排序。 */
  readonly sortedRows: ReferralRow[];
  /** Legacy Reward History 表，按当前排序。 */
  readonly sortedLegacyRows: LegacyRewardRow[];
  /** 点同一列翻向，点新列换列并从降序起。 */
  readonly toggleReferralSort: (key: ReferralRowSortKey) => void;
  readonly toggleLegacySort: (key: LegacyRewardRowSortKey) => void;
}

/** 两张 referral 表的排序态 + 排好的行；初始为官方默认（成交量降序 / 时间降序）。 */
export function useReferralTables(overview: ReferralOverview | undefined): ReferralTables {
  const [referralSort, setReferralSort] = useState(DEFAULT_REFERRAL_ROW_SORT);
  const [legacySort, setLegacySort] = useState(DEFAULT_LEGACY_REWARD_ROW_SORT);
  const rows = overview?.state.stage === "ready" ? overview.state.rows : [];
  return {
    referralSort,
    legacySort,
    sortedRows: sortReferralRows(rows, referralSort),
    sortedLegacyRows: sortLegacyRewardRows(overview?.legacyRewardHistory ?? [], legacySort),
    toggleReferralSort: (key) =>
      setReferralSort((current) => nextReferralSort(current, key, "desc")),
    toggleLegacySort: (key) => setLegacySort((current) => nextReferralSort(current, key, "desc")),
  };
}

/**
 * Enter / Create Code 输入框的受控值：只收 `[A-Za-z0-9]`、≤20、自动转大写，非法输入整体拒绝
 * （输入框保持上一个合法值，`nextReferralCodeInput`）。
 */
export function useReferralCodeInput(): readonly [string, (next: string) => void] {
  const [code, setCode] = useState("");
  return [code, (next) => setCode((current) => nextReferralCodeInput(current, next))];
}
