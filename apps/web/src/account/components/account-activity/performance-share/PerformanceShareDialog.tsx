/**
 * PerformanceShareDialog —— perp / spot 共用的战绩分享弹窗（ADR-0099）。
 *
 * 装配三件事：收一个**冻结快照** prop、渲染卡面（`PerformanceShareCard`）、摆弹窗控件。
 * **零实时订阅**——弹窗开着期间 mark 继续推送，卡面不跟随；这是构造上的保证，
 * 快照由调用方在点击入口那一刻就地构造（既有形态：`MarginAdjustDialog` 同样收「打开时快照」
 * 当 prop）。
 *
 * 边界（ADR-0099 决策 2）：**卡外**控件（标题 / 按钮 / 提示）照常走 i18n；**卡内**串是
 * 恒定英文字面量，住在 `PerformanceShareCard` 里、不进 catalog。别把这条边界糊了。
 */
import { useRef, useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { DmCardInput } from "@sigla/social";
import { shareDmCard } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { useLocaleLang } from "@/platform/i18n/localeStore";
import { publicWebOrigin } from "@/platform/shell/env";

import { PerformanceShareCard } from "./PerformanceShareCard";
import { savePerformanceShareCardImage } from "./performanceShareImage";
import type { PerformanceShareSnapshot } from "./performanceShareSnapshot";
import {
  performanceShareDefaultText,
  performanceShareImageFileName,
  performanceShareIntentUrl,
  performanceShareMarketUrl,
} from "./performanceShareTargets";

interface PerformanceShareDialogProps {
  /** 打开时的冻结卡面快照；null 即关闭。 */
  readonly snapshot: PerformanceShareSnapshot | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function PerformanceShareDialog({
  snapshot,
  onOpenChange,
}: PerformanceShareDialogProps): JSX.Element {
  return (
    <Dialog open={snapshot !== null} onOpenChange={onOpenChange}>
      <DialogContent data-testid="position-share-dialog" size="lg">
        <DialogHeader>
          <DialogTitle>
            {snapshot?.kind === "spot" ? (
              <Trans>Share Spot Performance</Trans>
            ) : (
              <Trans>Share Position</Trans>
            )}
          </DialogTitle>
        </DialogHeader>
        {snapshot !== null && (
          <PerformanceShareBody key={`${snapshot.kind}:${snapshot.coin}`} snapshot={snapshot} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PerformanceShareBody({
  snapshot,
}: {
  readonly snapshot: PerformanceShareSnapshot;
}): JSX.Element {
  const { t } = useLingui();
  const lang = useLocaleLang();
  const cardRef = useRef<HTMLDivElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  // 默认文案给一个合理值，用户不想改就直接发（改动只活在本弹窗生命周期内）。
  const [text, setText] = useState(() => performanceShareDefaultText(snapshot));

  const marketUrl = performanceShareMarketUrl(snapshot, publicWebOrigin, lang);
  const positionCard: DmCardInput | null =
    snapshot.kind === "perp"
      ? {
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
        }
      : null;

  const onCopyLink = (): void => {
    navigator.clipboard?.writeText(marketUrl).then(
      () => {
        toast.success(t`Link copied.`);
      },
      () => {
        toast.error(t`The link couldn't be copied.`);
      },
    );
  };

  const onSaveImage = (): void => {
    const node = cardRef.current;
    if (!node || isSaving) return;
    setIsSaving(true);
    savePerformanceShareCardImage(node, performanceShareImageFileName(snapshot))
      .catch(() => {
        toast.error(t`The image couldn't be saved. Please try again.`);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto">
        <div ref={cardRef} className="w-fit">
          <PerformanceShareCard snapshot={snapshot} />
        </div>
      </div>

      <Textarea
        data-testid="position-share-text"
        aria-label={t`Post text`}
        rows={2}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          data-testid="position-share-save"
          disabled={isSaving}
          onClick={onSaveImage}
          className="flex-1"
        >
          {isSaving ? <Trans>Saving…</Trans> : <Trans>Save Image</Trans>}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="position-share-copy-link"
          onClick={onCopyLink}
          className="flex-1"
        >
          <Trans>Copy Link</Trans>
        </Button>
        {positionCard !== null && (
          <Button
            type="button"
            variant="outline"
            data-testid="position-share-dm"
            onClick={() => {
              shareDmCard(positionCard);
            }}
            className="flex-1"
          >
            <Trans>Send in message</Trans>
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          data-testid="position-share-x"
          className="flex-1"
          asChild
        >
          <a
            href={performanceShareIntentUrl(text, marketUrl)}
            target="_blank"
            rel="noreferrer noopener"
          >
            <Trans>Share on X</Trans>
          </a>
        </Button>
      </div>

      {/* 平台限制，不是缺陷：X 的 web intent 挂不了本地图（HL 同样如此）。没有这句用户会以为图丢了。 */}
      <p className="text-muted-foreground text-label" data-testid="position-share-attach-note">
        <Trans>Save the image and attach it manually — X can&apos;t upload it for you.</Trans>
      </p>
    </div>
  );
}
