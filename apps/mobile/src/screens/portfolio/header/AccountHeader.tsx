// Account 屏头部（SIGLA-1060）—— 照稿 screen-portfolio.jsx `PortfolioScreen` 的 Header：
// 钱包头本体与 Home 共用 `WalletTopBar`（SIGLA-1455，切 tab 不跳），本文件只往 `sub` 槽挂
// Portfolio / Perps / Assets 三子 tab。Header 不在滚动容器里，子 tab 因而恒吸顶。
import type { SharedValue } from "react-native-reanimated";
import { useLingui } from "@lingui/react/macro";

import { LineTabs } from "../../../ui";
import { WalletTopBar } from "./WalletTopBar";

export type AccountSubTab = "portfolio" | "perps" | "assets";

function AccountSubTabs({
  value,
  onChange,
  position,
}: {
  value: AccountSubTab;
  onChange: (tab: AccountSubTab) => void;
  position: SharedValue<number> | undefined;
}) {
  const { t } = useLingui();
  // 与 Trade 的 Perps / Spot / Outcome 同档（`lg`），两屏一级子 tab 同字号同高，切底栏 tab 头部不跳。
  return (
    <LineTabs
      testID="portfolio-subtab"
      size="lg"
      options={[
        { value: "portfolio", label: t`Portfolio` },
        { value: "perps", label: t`Perps` },
        { value: "assets", label: t`Assets` },
      ]}
      value={value}
      onChange={onChange}
      position={position}
    />
  );
}

/**
 * 顶栏无左槽（ADR-0286 §4 2026-11-19 修订，与 Trade 同形）；子 tab 三态都在场，
 * 与就绪态同一版式（SIGLA-643 的「骨架 → 内容一跳」）。
 */
export function AccountHeader({
  subTab,
  onSubTabChange,
  position,
}: {
  subTab: AccountSubTab;
  onSubTabChange: (tab: AccountSubTab) => void;
  /** 横滑 pager 喂的分数 tab 位（指示条跟手）；骨架态无 pager，不传。 */
  position?: SharedValue<number>;
}) {
  return (
    <WalletTopBar
      sub={<AccountSubTabs value={subTab} onChange={onSubTabChange} position={position} />}
    />
  );
}
