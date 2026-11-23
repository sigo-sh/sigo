// 收款地址分享 sheet（SIGLA-915 起于 Unit，SIGLA-916 上提为通用；ADR-0063 命令式底座）——
// 各收款场景的薄适配（`UnitDepositShareSheet` / `EmbeddedDepositShareSheet`）把场景文案
// 拼好后挂它。形态同仓位分享：卡面预览 + 存图 / 系统分享两个按钮，存图权限被拒只出 toast，
// 「分享」照常可用（降级不崩，管线见 `platform/share-card/`）。
//
// 只收点击那一刻的 ready 地址与文案（零订阅）：用户存下来的图必须等于他打开时看到的图。
// 分享 payload 双载：图（卡面自足）+ 随图文字（`message`，Android 只发图）。
import { useRef } from "react";
import { View, type ViewInstance } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useShareCardExport } from "../../../platform/share-card/useShareCardExport";
import { Button, SheetHeader } from "../../../ui";
import {
  ReceiveAddressShareCard,
  type ReceiveAddressShareCardProps,
} from "./ReceiveAddressShareCard";

export interface ReceiveAddressShareSheetProps extends Omit<
  ReceiveAddressShareCardProps,
  "ref" | "isTestnet"
> {
  /** 随图文字：必须自足（地址 + 网络 + 警示），接收方可能只拿到文字。 */
  readonly message: string;
}

export function ReceiveAddressShareSheet({ message, ...card }: ReceiveAddressShareSheetProps) {
  const { t } = useLingui();
  const cardRef = useRef<ViewInstance>(null);
  const exporter = useShareCardExport(() => cardRef.current, { message });

  return (
    <>
      <SheetHeader title={t`Share deposit address`} />
      <View className="px-5">
        <View className="items-center">
          <ReceiveAddressShareCard
            ref={cardRef}
            {...card}
            isTestnet={platformRuntime.network.getCurrentNetwork() === "testnet"}
          />
        </View>
        <View className="mt-4 flex-row gap-2.5 pb-2">
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            disabled={exporter.isBusy}
            testID="receive-share-save"
            onPress={exporter.saveImage}
          >
            {t`Save image`}
          </Button>
          <Button
            style={{ flex: 1 }}
            disabled={exporter.isBusy}
            testID="receive-share-system"
            onPress={exporter.shareImage}
          >
            {/* 同仓位分享：裸 `Share` 易被译成名词「股份」，拆 msgctxt。 */}
            {t({ message: "Share", context: "deposit-address-share" })}
          </Button>
        </View>
      </View>
    </>
  );
}
