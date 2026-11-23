// 仓位分享 sheet body（ADR-0099 分享卡为对外发布物）——持仓面板自持的原生 sheet 内渲染（ADR-0233，
// SIGLA-1913），快照在持仓卡点击那一刻冻进 sheet 主体。
//
// **零订阅**：只收一份点击那一刻构造好的冻结 `PositionShareSnapshot`。sheet 开着期间 mark 继续推送，
// 卡面不跟随——用户存下来的图必须等于他打开时看到的图。别在这里加任何 `useMarkPrice` / 账户读。
//
// 边界（ADR-0099 决策 2）：**卡内**恒定英文、恒定深色（`PositionShareCard`）；**卡外**——标题、
// 两个按钮、失败反馈——照常走 mobile i18n 与本壳主题。
import { useRef } from "react";
import { View, type ViewInstance } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { PositionShareSnapshot } from "@sigla/perps";
import { shareDmCard } from "@sigla/social/shell";

import { useShareCardExport } from "../../../../platform/share-card/useShareCardExport";
import { Button, SheetHeader } from "../../../../ui";
import { PositionShareCard } from "./PositionShareCard";

export function PositionShareSheet({ snapshot }: { readonly snapshot: PositionShareSnapshot }) {
  const { t } = useLingui();
  const cardRef = useRef<ViewInstance>(null);
  const exporter = useShareCardExport(() => cardRef.current);

  return (
    <>
      <SheetHeader title={t`Share position`} />
      <View className="px-5">
        <View className="items-center">
          <PositionShareCard ref={cardRef} snapshot={snapshot} />
        </View>
        <View className="mt-4 flex-row gap-2.5 pb-2">
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            disabled={exporter.isBusy}
            testID="position-share-save"
            onPress={exporter.saveImage}
          >
            {t`Save image`}
          </Button>
          <Button
            style={{ flex: 1 }}
            disabled={exporter.isBusy}
            testID="position-share-system"
            onPress={exporter.shareImage}
          >
            {/* 裸的 `Share` 在 16 个语种里极易被译成名词「股份」——按仓库对歧义短标签的约定拆 msgctxt。 */}
            {t({ message: "Share", context: "position-share" })}
          </Button>
        </View>
        <Button
          variant="secondary"
          className="mt-2"
          testID="position-share-dm"
          onPress={() => {
            shareDmCard({
              kind: "position",
              ref: snapshot.coin,
              payload: {
                kind: "position",
                snapshotAt: new Date().toISOString(),
                coin: snapshot.coin,
                displayName: snapshot.displayName,
                isLong: snapshot.isLong,
                leverage: snapshot.leverage,
                roePct: snapshot.roePct ?? null,
                entryPrice: snapshot.entryPrice ?? null,
                markPrice: snapshot.markPrice ?? null,
              },
            });
          }}
        >
          {t`Send in message`}
        </Button>
      </View>
    </>
  );
}
