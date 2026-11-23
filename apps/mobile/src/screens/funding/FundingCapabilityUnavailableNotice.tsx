// 资金能力不可用态（SIGLA-871，与 web 同口径的 fail closed 面）——capability 投影发布不出
// 任何可执行 route 时（vendor 未授权 / 报价漂移 / 上游读不到），容器不铺一张点不动的死表单，
// 只显不可用文案。Asset 行仍然渲染：多资产开放后某一资产暂不可用时，用户仍能切回别的资产
// 自愈，不必退出重进（对齐 web `FundingUnavailableNotice` 的同一条理由）。
import { Text, View } from "react-native";

import type { FundingAssetOption, FundingDirection } from "@sigla/funds";

import { FundingAssetChoice } from "./FundingAssetChoice";

interface Props {
  readonly direction: FundingDirection;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly selected: string;
  readonly onSelectAsset: (symbol: string) => void;
  readonly message: string;
  readonly testID: string;
}

export function FundingCapabilityUnavailableNotice({
  direction,
  assetOptions,
  selected,
  onSelectAsset,
  message,
  testID,
}: Props) {
  return (
    <View testID={testID} className="gap-3 px-2 py-6">
      {assetOptions.length > 0 && (
        <FundingAssetChoice
          direction={direction}
          assetOptions={assetOptions}
          selected={selected}
          onSelect={onSelectAsset}
          testID={`${testID}-asset`}
        />
      )}
      <Text className="font-normal text-center text-body text-muted-foreground">{message}</Text>
    </View>
  );
}
