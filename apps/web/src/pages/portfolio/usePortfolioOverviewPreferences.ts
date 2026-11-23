// Portfolio 总览卡偏好的 **web storage 绑定**（SIGLA-1272）。
//
// 形状、默认值、版本校验与恢复规则全在 `@sigla/portfolio` 的平台中立契约里，范式照抄账户活动
// 偏好（SIGLA-517）：两壳共用一份，才不会在「未知 enum 怎么办 / 版本对不上怎么办」上各漂出
// 一套答案。本文件只负责把它接到 `localStorage` 上。
import { useEffect, useState } from "react";

import type {
  PortfolioOverviewPreferences,
  StoredPortfolioOverviewPreferences,
} from "@sigla/portfolio";
import {
  PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
  readPortfolioOverviewPreferences,
  serializePortfolioOverviewPreferences,
  updatePortfolioOverviewPreferences,
} from "@sigla/portfolio/shell";

function persistPreferences(preferences: PortfolioOverviewPreferences): void {
  try {
    globalThis.localStorage.setItem(
      PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
      serializePortfolioOverviewPreferences(preferences),
    );
  } catch {
    // localStorage 不可用时仍保留当前会话内状态。
  }
}

function readPreferences(): StoredPortfolioOverviewPreferences {
  try {
    return readPortfolioOverviewPreferences(
      globalThis.localStorage.getItem(PORTFOLIO_OVERVIEW_PREFERENCES_KEY),
    );
  } catch {
    // 读取本身抛错（隐私模式 / 被禁用）：用默认值继续，不阻断总览渲染。
    return { ...readPortfolioOverviewPreferences(null), shouldRepairStorage: true };
  }
}

export function usePortfolioOverviewPreferences(): {
  readonly preferences: PortfolioOverviewPreferences;
  readonly update: (patch: Partial<Omit<PortfolioOverviewPreferences, "version">>) => void;
} {
  const [stored, setStored] = useState(readPreferences);

  useEffect(() => {
    if (stored.shouldRepairStorage) persistPreferences(stored.preferences);
  }, [stored.preferences, stored.shouldRepairStorage]);

  const update = (patch: Partial<Omit<PortfolioOverviewPreferences, "version">>): void => {
    setStored((current) => {
      const preferences = updatePortfolioOverviewPreferences(current.preferences, patch);
      persistPreferences(preferences);
      return { preferences, shouldRepairStorage: false };
    });
  };

  return { preferences: stored.preferences, update };
}
