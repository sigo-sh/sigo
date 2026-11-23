/**
 * FundingUnavailableNotice — 资金能力不可用态（SIGLA-294 fail closed 面）。
 *
 * 关键约束：**Asset 行必须留着**。弹窗宿主常驻 layout，资产选择跨开关存活；若不可用态把
 * 整张表单连 Asset 行一起换掉，用户选中一个当前没有可执行 route 的资产后就再也切不回去，
 * 只能刷新页面。留下 Asset 行 = 不可用态永远可自愈。
 */
import type { FundingAssetOption } from "./FundingAssets";
import { FundingAssetPicker } from "./FundingFormBlocks";

interface Props {
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly message: string;
  readonly testId: string;
}

export function FundingUnavailableNotice({
  asset,
  assetOptions,
  onAssetChange,
  message,
  testId,
}: Props) {
  return (
    <div className="flex flex-col gap-2.5" data-testid={testId}>
      {assetOptions.length > 0 && (
        <FundingAssetPicker
          asset={asset}
          assetOptions={assetOptions}
          onAssetChange={onAssetChange}
        />
      )}
      <p className="text-muted-foreground text-body-lg px-0.5">{message}</p>
    </div>
  );
}
