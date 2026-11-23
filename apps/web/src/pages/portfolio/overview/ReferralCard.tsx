import { Plural, Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { useReferral } from "@sigla/referrals";
import { resolveReferralBenefits } from "@sigla/referrals/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialUsd,
  formatTrimmedPercent as formatReferralPercent,
  type Address,
} from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { StatTile } from "@sigla/uikit";

import { useMaskBalances } from "@/account";

import { ValueSkeleton } from "./text";

// 稿「返佣摘要」：Referrals 收进账户菜单后在 Portfolio 二次曝光。累计返佣 / 被推荐人数 / 分成比例
// 全部读 `@sigla/referrals` 的读模型（与 /referrals 页同一份数据）；未连接 / 取数失败显 "--"，不伪造数。
export function ReferralCard({ address }: { readonly address: Address | undefined }) {
  const { locale } = useParams({ from: "/$locale" });
  const referral = useReferral(address, ACTIVE_MARKET_DATA_DEMAND);
  const maskBalances = useMaskBalances();
  const overview = referral.data;
  const benefits = overview === undefined ? undefined : resolveReferralBenefits(overview.state);
  const isLoading = address !== undefined && referral.isPending;

  return (
    <StatTile
      data-testid="portfolio-referral-card"
      aria-busy={isLoading}
      label={
        <span className="flex items-center justify-between gap-2">
          <Trans>Referral Rewards</Trans>
          <Link
            to="/$locale/referrals"
            params={{ locale }}
            className="text-primary shrink-0 font-medium hover:underline"
          >
            <Trans>Invite friends</Trans>
          </Link>
        </span>
      }
      value={
        <span data-testid="portfolio-referral-rewards">
          {isLoading ? (
            <ValueSkeleton className="h-6 w-24" />
          ) : overview === undefined ? (
            "--"
          ) : (
            maskBalance(formatOfficialUsd(overview.stats.rewardsEarned), maskBalances)
          )}
        </span>
      }
      change={
        overview === undefined || benefits === undefined ? undefined : (
          <span className="font-sans">
            <Trans>
              <Plural
                value={overview.stats.tradersReferred}
                one="# friend traded"
                other="# friends traded"
              />{" "}
              · {formatReferralPercent(benefits.referrerKeepPercent)}% of their fees
            </Trans>
          </span>
        )
      }
    />
  );
}
