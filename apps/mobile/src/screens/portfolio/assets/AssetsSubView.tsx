// Account · Assets 子视图（SIGLA-1060 骨架 → SIGLA-1066 照稿成形，设计稿 `MAssetsTab`）：
// 资产列表 + 点行拉起资产详情 sheet。下拉刷新 = 余额手势刷新（只刷余额来源，不扇出）。
import { usePortfolioBalancesRefresh } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import { AccountSubViewScroll } from "../AccountSubViewScroll";
import { AssetsList } from "./AssetsList";

export function AssetsSubView({ address, active }: { address: Address; active: boolean }) {
  const refresh = usePortfolioBalancesRefresh(address);
  return (
    <AccountSubViewScroll refresh={refresh} active={active} testID="portfolio-view-assets">
      <AssetsList address={address} />
    </AccountSubViewScroll>
  );
}
