// 手机批准卡（SIGLA-2253，规格 §4.3 / §4.4）：电脑上要做的那一件事，同一份结构化动作——bot 名、电脑名、动作类别、精确参数，
// 恒带污染提示。手机上只有「拒绝 / 允许一次」，不能打开信任；不是这台电脑的审批手机、或已有结论 / 不再等，就只读。
// 纯展示：签名与提交在 `DesktopApprovalScreen`。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { DesktopApprovalFieldKind, DesktopApprovalRequestView } from "@sigla/execution-target";

import { useSecondClock } from "../../platform/clock/useSecondClock";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { BottomActionBar, Button, Callout, Card, Icon, IconHero, Tag } from "../../ui";

export type DesktopApprovalBusy = "allow_once" | "deny" | null;

export function DesktopApprovalCard({
  view,
  busy,
  error,
  onAllow,
  onDeny,
}: {
  readonly view: DesktopApprovalRequestView;
  readonly busy: DesktopApprovalBusy;
  /** 提交失败的说明（已本地化）；null = 没出错。 */
  readonly error: ReactNode | null;
  readonly onAllow: () => void;
  readonly onDeny: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { content, nodeName } = view;
  const botName = content.botName;
  const decidable = view.status === "pending" && view.approverId !== null;
  const left = useRemainingTime(view.expiresAt, decidable);
  const leftLabel =
    left === null
      ? null
      : i18n._(msg({ message: `Waiting · ${ph({ time: remainingLabel(left) })} left` }));
  return (
    <View className="flex-1">
      <View className="flex-1 gap-3 px-gutter pt-3">
        <Card testID="desktop-approval-card">
          <View className="gap-3">
            <View className="flex-row items-start gap-[10.5px]">
              <View
                // radius-exempt: 动作类别图标块 36 / 圆角 10，稿 `mobile-desktop-approval`
                className="h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[10px] bg-fill-2"
              >
                <Icon name="laptop-outline" size={20} color={colors.foreground} />
              </View>
              <Text className="min-w-0 flex-1 text-body font-bold text-foreground">
                <Trans>
                  {botName} wants to do something on {nodeName}
                </Trans>
              </Text>
            </View>
            <View className="flex-row items-center gap-[7px]">
              <Tag>
                <CategoryLabel category={content.category} />
              </Tag>
              {leftLabel !== null && (
                <Text testID="desktop-approval-left" className="text-caption text-text-3">
                  {leftLabel}
                </Text>
              )}
            </View>
            {content.background ? (
              <Text className="text-label text-muted-foreground">
                {t`Runs in the background for up to 6 hours`}
              </Text>
            ) : null}
            {content.userIntent === null ? null : (
              // 用户原话摘要（SIGLA-2266）：同电脑确认窗「Your request」，排在参数前。
              <View className="gap-0.5" testID="desktop-approval-intent">
                <Text className="text-caption text-muted-foreground">{t`Your request`}</Text>
                <Text className="text-body text-foreground" selectable>
                  {content.userIntent}
                </Text>
              </View>
            )}
            {content.fields.map((field, index) => (
              // 字段顺序就是执行器给的顺序（同一份结构化动作），下标即身份。
              <View key={index} className="gap-0.5" testID={`desktop-approval-field-${field.kind}`}>
                <Text className="text-caption text-muted-foreground">
                  <FieldLabel kind={field.kind} />
                </Text>
                <Text className="text-body text-foreground" selectable>
                  {field.value}
                </Text>
              </View>
            ))}
          </View>
        </Card>
        {/* 恒在（规格 §4.3）：不看本次对话有没有真的读过外部内容。 */}
        <Callout tone="warning" testID="desktop-approval-taint">
          {t`This conversation has read outside content. This request may have been prompted by a web page or file.`}
        </Callout>
        <Outcome view={view} />
        {error === null ? null : (
          <Callout tone="short" alert testID="desktop-approval-error">
            {error}
          </Callout>
        )}
      </View>
      {decidable ? (
        <BottomActionBar testID="desktop-approval-actions">
          <Button
            variant="secondary"
            full
            testID="desktop-approval-deny"
            loading={busy === "deny"}
            disabled={busy !== null}
            onPress={onDeny}
          >{t`Decline`}</Button>
          <Button
            variant="primary"
            full
            testID="desktop-approval-allow"
            loading={busy === "allow_once"}
            disabled={busy !== null}
            onPress={onAllow}
          >{t`Allow once`}</Button>
        </BottomActionBar>
      ) : null}
    </View>
  );
}

/** 还在等时的剩余时长（稿面「Waiting · 4:12 left」）；已有结论 / 到期字段不可解析 → null。 */
function useRemainingTime(expiresAt: string, active: boolean): number | null {
  const at = Date.parse(expiresAt);
  const now = useSecondClock(active && Number.isFinite(at));
  if (!Number.isFinite(at)) return null;
  const remaining = at - now;
  return remaining > 0 ? remaining : null;
}

/** `4:12`：剩余分钟:秒（不进位成整分钟，免得最后一分钟显示 0）。 */
function remainingLabel(remainingMs: number): string {
  const minutes = Math.floor(remainingMs / 60_000);
  const seconds = Math.floor((remainingMs % 60_000) / 1_000);
  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
}

/** 卡下的状态：等待中可批 / 不是审批手机 / 已允许 / 已拒绝 / 不再等。 */
function Outcome({ view }: { readonly view: DesktopApprovalRequestView }) {
  const { t } = useLingui();
  const { nodeName } = view;
  switch (view.status) {
    case "pending":
      return view.approverId === null ? (
        <Callout tone="neutral" testID="desktop-approval-not-approver">
          <Trans>
            This phone isn’t an approval phone for {nodeName}. Approve it on that computer, or add
            this phone in its settings.
          </Trans>
        </Callout>
      ) : null;
    case "allowed":
      return (
        <IconHero
          tone="long"
          icon="checkmark-circle-outline"
          title={t`Allowed`}
          testID="desktop-approval-allowed"
        >
          {view.by === "phone" ? <ByPhone name={view.byName} /> : t`Allowed on the computer.`}
        </IconHero>
      );
    case "denied":
      return (
        <IconHero
          tone="short"
          icon="close-circle-outline"
          title={t`Declined`}
          testID="desktop-approval-denied"
        >
          {view.by === "phone" ? t`Declined on a phone.` : t`Declined on the computer.`}
        </IconHero>
      );
    case "closed":
      return (
        <IconHero
          tone="neutral"
          icon="time-outline"
          title={t`No longer waiting`}
          testID="desktop-approval-closed"
        >
          {t`This request timed out or was stopped, so nothing will happen.`}
        </IconHero>
      );
  }
}

function ByPhone({ name }: { readonly name: string | null }) {
  const { t } = useLingui();
  if (name === null) return <>{t`Allowed on a phone.`}</>;
  return <Trans>Allowed on {name}.</Trans>;
}

function CategoryLabel({
  category,
}: {
  readonly category: DesktopApprovalRequestView["content"]["category"];
}) {
  const { t } = useLingui();
  switch (category) {
    case "browser":
      return <>{t`Browser`}</>;
    case "files":
      return <>{t`Files`}</>;
    case "command":
      return <>{t`Command`}</>;
  }
}

function FieldLabel({ kind }: { readonly kind: DesktopApprovalFieldKind }) {
  const { t } = useLingui();
  const labels: Record<DesktopApprovalFieldKind, string> = {
    url: t`Page`,
    element: t`Element`,
    text: t`Text to enter`,
    path: t`File`,
    content: t`Content`,
    command: t`Command`,
    cwd: t`Folder`,
  };
  return <>{labels[kind]}</>;
}
