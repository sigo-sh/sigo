// 举报私信 / 举报账户 / 请求横幅 Block and report（SIGLA-2147 / 2148 定稿，SIGLA-2150）：
// 选原因后交服务端；消息举报会冻结证据快照。三种 mode 共用一只 sheet（由私信屏持有）。
// 群 staff 的 Remove message…（SIGLA-2331）也复用：原因与举报同一套，作者收到带原因的处置通知、可申诉。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ChatMessageView } from "@sigla/chat-kernel";
import type { ReportReason } from "@sigla/social";
import { DM_REPORT_REASONS } from "@sigla/social/shell";

import { Sheet, SheetHeader, type SubjectSheet } from "../../ui";

export type DmReportMode = "message" | "user" | "group" | "block-request" | "remove-message";

export interface DmReportRequest {
  readonly mode: DmReportMode;
  /** `message` / `block-request` 的举报目标（block-request 取请求里的第一条）。 */
  readonly item: ChatMessageView | null;
  /** 对方显示名（block-request 的说明句里用）。 */
  readonly name: string;
  /** `@leo` 或没有用户名时的显示名（账户举报标题用）。 */
  readonly handle: string;
}

export function DmReportSheet({
  sheet,
  onReport,
}: {
  readonly sheet: SubjectSheet<DmReportRequest, void>;
  /** 返回 true = 已受理，sheet 关闭。 */
  readonly onReport: (request: DmReportRequest, reason: ReportReason) => Promise<boolean>;
}) {
  const { t, i18n } = useLingui();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = sheet.subject;
  const reasonLabel = (value: ReportReason): string => {
    switch (value) {
      case "spam":
        return t`Spam`;
      case "harassment":
        return t`Harassment`;
      case "scam":
        return t`Scam or fraud`;
      case "illegal":
        return t`Illegal content`;
      case "impersonation":
        return t`Impersonation or fake account`;
      case "other":
        return t`Something else`;
    }
  };
  const { title, caption } = (() => {
    if (request === null) return { title: t`Report`, caption: "" };
    switch (request.mode) {
      case "block-request":
        return {
          title: t`Block and report`,
          caption: i18n._(
            msg({
              message: `${ph({ name: request.name })} will be blocked and the request deleted. We keep a copy of the message and its images for review.`,
            }),
          ),
        };
      case "remove-message":
        return {
          title: t`Remove message`,
          caption: t`The message is removed for everyone. Its author is told the reason and can appeal.`,
        };
      case "user":
        return {
          title: i18n._(msg({ message: `Report ${ph({ handle: request.handle })}` })),
          caption: t`We review the account within 24 hours. To report a specific message, long-press it.`,
        };
      case "group":
        return {
          title: i18n._(msg({ message: `Report ${ph({ name: request.name })}` })),
          caption: t`We review the group within 24 hours. Scam and impersonation reports go to the Sigla operations team.`,
        };
      case "message":
        return {
          title: t`Report message`,
          caption: t`We keep a copy of the reported message and its images for review, even if it is unsent later.`,
        };
    }
  })();
  return (
    <Sheet controller={sheet.controller} testID="dm-report-sheet">
      {request !== null && (
        <>
          <SheetHeader title={title} />
          <View className="gap-3 px-gutter pb-6">
            <Text className="text-caption text-text-3">{caption}</Text>
            <View className="overflow-hidden rounded-card bg-card">
              {DM_REPORT_REASONS.map((reason) => (
                <Pressable
                  key={reason}
                  testID={`dm-report-reason-${reason}`}
                  accessibilityRole="button"
                  accessibilityLabel={reasonLabel(reason)}
                  disabled={pending}
                  onPress={() => {
                    setPending(true);
                    setFailed(false);
                    void onReport(request, reason).then((ok) => {
                      setPending(false);
                      if (ok) void sheet.controller.confirm();
                      else setFailed(true);
                    });
                  }}
                  className="border-hair min-h-[48px] justify-center border-b px-gutter"
                >
                  <Text className="text-body text-foreground">{reasonLabel(reason)}</Text>
                </Pressable>
              ))}
            </View>
            {failed && (
              <Text testID="dm-report-error" className="text-caption text-short">
                <Trans>Couldn’t send the report. Try again.</Trans>
              </Text>
            )}
          </View>
        </>
      )}
    </Sheet>
  );
}
