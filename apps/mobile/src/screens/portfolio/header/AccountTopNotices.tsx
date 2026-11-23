// Account 顶部的两块提醒（SIGLA-1654：Home 下线后从首页搬来）—— iCloud 备份失败提醒 + 零权益入金引导卡，
// 各自带判定、不该出现时不渲染。挂在子 tab 头之下、pager 之外：三个子 tab 都看得到，不随横滑位移。
import { usePortfolioOverview } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { BackupHomeNotice } from "./BackupHomeNotice";
import { FundAccountRegion } from "./FundAccountRegion";

export function AccountTopNotices({ address }: { address: Address }) {
  const { overview, isLoading } = usePortfolioOverview(address, useScreenDemand());
  return (
    <>
      <BackupHomeNotice />
      <FundAccountRegion address={address} overview={overview} isLoading={isLoading} />
    </>
  );
}
