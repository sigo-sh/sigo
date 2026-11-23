// 群处置通知的本地化文案（横幅 / 封禁面板 / 申诉弹窗共用）：原因类别码 → 文案。时刻格式见 `groupNoticeTime.ts`（两壳合一，SIG-159）。
import { useLingui } from "@lingui/react/macro";

/** 处置原因类别（句中小写，照稿「You’re muted until 16:40 (spam).」）。 */
export function useNoticeReason(reason: string): string {
  const { t } = useLingui();
  switch (reason) {
    case "spam":
      return t`spam`;
    case "harassment":
      return t`harassment`;
    case "scam":
      return t`scam`;
    case "illegal":
      return t`illegal content`;
    case "impersonation":
      return t`impersonation`;
    case "automod":
      return t`automated moderation`;
    default:
      return t`other`;
  }
}

/** 处置原因类别（独立成行，首字母大写：申诉摘要的 Reason 行）。 */
export function useNoticeReasonTitle(reason: string): string {
  const { t } = useLingui();
  switch (reason) {
    case "spam":
      return t`Spam`;
    case "harassment":
      return t`Harassment`;
    case "scam":
      return t`Scam`;
    case "illegal":
      return t`Illegal content`;
    case "impersonation":
      return t`Impersonation`;
    case "automod":
      return t`Automated moderation`;
    default:
      return t`Other`;
  }
}
