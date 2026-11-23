// Unit 充值面板（form=address，SIGLA-874 地址卡 + SIGLA-915 底部导出动作）。
//
// 底部 CTA = 「Share address」——导出收款分享卡（ADR-0145 Addendum：mobile 底部 CTA 是导出动作；
// 静态「等待到账」CTA 禁用，pending 只由 Unit operation 驱动，见地址卡内的 operation 行）。
// 地址三态在这里持有一份，地址卡与按钮可用态吃同一份：只有 ready（且最小额已知）才有东西可导出。
import { useLingui } from "@lingui/react/macro";

import {
  useUnitDepositAddress,
  type FundingAssetOption,
  type FundingCapability,
} from "@sigla/funds";
import type { Address } from "@sigla/shared-kernel";

import { Button, Sheet, useSheetWith } from "../../../ui";
import { TransferPanelShell } from "../TransferPanelShell";
import { UnitDepositAddressCard } from "./UnitDepositAddressCard";
import { UnitDepositShareSheet, type UnitDepositShareSheetProps } from "./UnitDepositShareSheet";

interface UnitDepositPanelProps {
  readonly capability: FundingCapability;
  readonly masterAddress: Address | null;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
}

export function UnitDepositPanel({
  capability,
  masterAddress,
  asset,
  assetOptions,
  onAssetChange,
}: UnitDepositPanelProps) {
  const { t } = useLingui();
  // 分享 sheet 自持（ADR-0233）：主体 = 点击那一刻的 ready 地址与报价（导出物等于打开时看到的）。
  const shareSheet = useSheetWith<UnitDepositShareSheetProps>();
  const addressState = useUnitDepositAddress({ capability, masterAddress, enabled: true });
  // 最小额也是导出上下文的一部分：报价里缺它就不让导出（卡面只会印占位「…」，等于导出一枚
  // 不带最小额的地址）。地址卡本身照常展示。
  const readyAddress =
    addressState.status === "ready" && capability.minimum !== null ? addressState.address : null;

  return (
    <>
      <TransferPanelShell
        footer={
          <Button
            testID="unit-deposit-share"
            variant="primary"
            size="large"
            full
            disabled={readyAddress === null}
            onPress={() => {
              if (readyAddress === null) return;
              void shareSheet.present({ capability, address: readyAddress });
            }}
          >
            {t`Share address`}
          </Button>
        }
      >
        <UnitDepositAddressCard
          capability={capability}
          masterAddress={masterAddress}
          addressState={addressState}
          asset={asset}
          assetOptions={assetOptions}
          onAssetChange={onAssetChange}
        />
      </TransferPanelShell>
      <Sheet controller={shareSheet.controller} testID="unit-deposit-share-native-sheet">
        {shareSheet.subject !== null && <UnitDepositShareSheet {...shareSheet.subject} />}
      </Sheet>
    </>
  );
}
