// Account 顶部「Fund your account」引导卡（SIGLA-1405；SIGLA-1654 随 Home 下线从首页搬来）—— 已登录且 Total Equity 已知且为零时出现，
// 不读持仓数（有持仓必有权益 > 0，见 portfolio CONTEXT.md「Current Equity Snapshot」）。
// 自带三态判定（登录 × 已知 × 零值），不依赖外层 AuthGate 的分支结构——四种不渲染态与一种
// 渲染态收在同一组件里，组件测可以一次性覆盖全部（父票 SIGLA-1402 决策）。
// 样式对稿 `screen-home.jsx` 的 `HomeStart`：填充面 + 无外边框，直接用 `ui/Card`（圆角 / 内边距同稿 `Card`）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { PortfolioOverview } from "@sigla/portfolio";
import { safeBN, type Address } from "@sigla/shared-kernel";

import { Button, Card } from "../../../ui";

export function FundAccountRegion({
  address,
  overview,
  isLoading,
}: {
  readonly address: Address | undefined;
  readonly overview: PortfolioOverview;
  readonly isLoading: boolean;
}) {
  const { t } = useLingui();
  const router = useRouter();

  if (address === undefined) return null;
  if (isLoading) return null;
  if (overview.totalEquityUsdc === undefined) return null;
  if (!safeBN(overview.totalEquityUsdc).isZero()) return null;

  return (
    <Card testID="home-fund-account" className="mx-gutter mt-4">
      <Text className="text-title font-bold text-foreground">{t`Fund your account`}</Text>
      <Text className="mt-1 text-body text-text-3">{t`Deposit USDC to start trading perps.`}</Text>
      <View className="mt-3 items-start">
        <Button
          testID="home-fund-account-deposit"
          variant="secondary"
          size="regular"
          onPress={() => router.push("/receive")}
        >
          {t`Deposit`}
        </Button>
      </View>
    </Card>
  );
}
