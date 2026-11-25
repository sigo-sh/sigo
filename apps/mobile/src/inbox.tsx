import type { InboxTarget } from "@sigo/notifications/contract";
import type {
  InboxEntry,
  InboxGroup,
  TerminalInbox,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";

import { refusalMessages } from "./account/computer-screen.tsx";
import { EnvironmentError, openInboxItem, subscribeInbox } from "./environment-api.ts";
import type { EnvironmentConnection } from "./environment/connection.ts";
import { AccessRefused } from "./environment/join.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { enablePush } from "./push-notifications.ts";
import {
  Button,
  Callout,
  Card,
  EmptyState,
  Inset,
  RetryRow,
  Row,
  Screen,
  SectionTitle,
  SkeletonList,
  Tag,
  type TagTone,
} from "./ui/index.ts";

const messages = {
  handled: "这项请求已处理。",
  superseded: "这项请求已被新请求替代。",
  unverifiable: "无法核对原请求的身份。请从待处理列表打开终端确认。",
  terminal_unavailable: "原终端已结束或失效。",
  core_unavailable: "暂时无法连接此 core，请重试。",
};

const groups: Record<InboxGroup, { label: string; tone: TagTone }> = {
  attention: { label: "等你处理", tone: "warning" },
  active: { label: "进行中", tone: "working" },
  done: { label: "已完成", tone: "success" },
  idle: { label: "空闲", tone: "neutral" },
};

/** 流断开后自动重新订阅的间隔。 */
const RESUBSCRIBE_MS = 3000;

interface FollowHandlers {
  navigate: (reference: TerminalReference) => void;
  update: (inbox: TerminalInbox) => void;
  notice: (notice: string, failed: boolean) => void;
}

function failureNotice(error: unknown) {
  return error instanceof AccessRefused
    ? refusalMessages[error.reason]
    : error instanceof EnvironmentError && error.status === 404
      ? "此提醒已失效。"
      : "暂时无法读取待处理事项，正在重新连接。";
}

/** 先核对要打开的请求，再订阅 Inbox 流；流结束或失败时返回 true 表示应重新订阅。 */
async function followInbox(
  connection: EnvironmentConnection,
  target: InboxTarget | undefined,
  signal: AbortSignal,
  { navigate, update, notice }: FollowHandlers,
): Promise<boolean> {
  try {
    if (target) {
      const result = await openInboxItem(connection, target, signal);
      if (signal.aborted) return false;
      if (result.status === "current") {
        navigate(result.reference);
        return false;
      }
      notice(messages[result.status], false);
    }
    for await (const inbox of subscribeInbox(connection, signal)) {
      if (signal.aborted) return false;
      update(inbox);
    }
    if (!signal.aborted) notice("与这台电脑的连接已断开，正在重新连接。", true);
  } catch (error) {
    if (signal.aborted) return false;
    notice(failureNotice(error), true);
    if (error instanceof AccessRefused) return false;
  }
  return !signal.aborted;
}

export function InboxScreen({
  service,
  environmentId,
  initialTarget,
  active,
  openTerminal,
}: {
  service: URL;
  environmentId: string;
  initialTarget?: InboxTarget;
  active: boolean;
  openTerminal: (reference: TerminalReference) => void;
}) {
  const [target, setTarget] = useState(initialTarget);
  const [inbox, setInbox] = useState<TerminalInbox>();
  const [status, setStatus] = useState({ notice: "", failed: false });
  const [pushNotice, setPushNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [registration, setRegistration] = useState<AbortController>();
  const navigate = useEffectEvent(openTerminal);
  const colors = useThemeColors();

  useEffect(() => {
    if (!active || registration) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void followInbox(relayConnectionFor(service, environmentId), target, signal, {
      navigate,
      update(next) {
        setInbox(next);
        setStatus((current) => (current.failed ? { notice: "", failed: false } : current));
      },
      notice: (notice, failed) => setStatus({ notice, failed }),
    }).then((again) => {
      if (again) retry = setTimeout(() => setAttempt((value) => value + 1), RESUBSCRIBE_MS);
    });
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [active, attempt, environmentId, registration, service, target]);

  useEffect(() => () => registration?.abort(), [registration]);

  async function register() {
    if (registration) return;
    const controller = new AbortController();
    setRegistration(controller);
    setPushNotice("");
    try {
      const result = await enablePush(service, environmentId, controller.signal);
      if (!controller.signal.aborted)
        setPushNotice(result === "enabled" ? "已登记加密提醒。" : "此设备未允许通知。");
    } catch {
      if (!controller.signal.aborted) setPushNotice("无法登记提醒，请检查设备通知设置和网络连接。");
    } finally {
      setRegistration(undefined);
    }
  }

  /** blocked 条目先核对请求再进终端；其余条目直接打开终端。 */
  function open(entry: InboxEntry) {
    if (entry.state !== "blocked") return openTerminal(entry.reference);
    setStatus({ notice: "", failed: false });
    const opening: InboxTarget = entry.request
      ? { request: entry.request }
      : { terminal: entry.reference };
    if (JSON.stringify(target) === JSON.stringify(opening)) setAttempt((value) => value + 1);
    else setTarget(opening);
  }

  const busy = !!registration || !active;
  const { notice, failed } = status;
  return (
    <Screen surface="plain">
      <ScrollView contentContainerStyle={styles.content}>
        <Inset className="gap-3">
          <Row
            size="sm"
            label="电脑"
            value={
              <Text selectable style={{ color: colors.mutedForeground }}>
                {environmentId}
              </Text>
            }
          />
          {notice && (
            <Callout tone={failed ? "destructive" : "info"} alert={failed} testID="inbox-notice">
              {notice}
            </Callout>
          )}
          {!inbox && !failed && (
            <SkeletonList
              count={3}
              accessibilityLabel={target ? "正在核实请求" : "正在读取待处理事项"}
              itemClassName="h-[72px] w-full rounded-card"
              className="gap-3"
            />
          )}
          {inbox?.fallback && (
            <EmptyState
              icon="file-tray-outline"
              title="这台电脑的终端还没有上报 agent 状态"
              text={
                inbox.fallback.length ? "可以直接打开下面的终端查看。" : "现在也没有运行中的终端。"
              }
              testID="inbox-empty"
            />
          )}
          {inbox?.fallback?.map(({ reference, title }) => (
            <Button
              key={reference.address + reference.coreId}
              variant="secondary"
              size="regular"
              full
              accessibilityLabel={`打开终端 ${title}`}
              disabled={busy}
              onPress={() => openTerminal(reference)}
            >
              {title}
            </Button>
          ))}
          {inbox?.entries.map((entry) => (
            <InboxCard
              key={entry.reference.address + entry.reference.coreId}
              entry={entry}
              disabled={busy}
              onOpen={() => open(entry)}
            />
          ))}
          {failed && (
            <RetryRow
              onRetry={() => {
                setStatus({ notice: "", failed: false });
                setAttempt((value) => value + 1);
              }}
              isRetrying={busy}
              accessibilityLabel="重试读取待处理事项"
              testID="inbox-retry"
            />
          )}
          <SectionTitle>通知</SectionTitle>
          <Button
            size="regular"
            full
            loading={!!registration}
            disabled={busy || !inbox}
            onPress={() => void register()}
          >
            登记加密提醒
          </Button>
          {pushNotice && (
            <Callout tone="info" testID="inbox-push-notice">
              {pushNotice}
            </Callout>
          )}
        </Inset>
      </ScrollView>
    </Screen>
  );
}

function InboxCard({
  entry,
  disabled,
  onOpen,
}: {
  entry: InboxEntry;
  disabled: boolean;
  onOpen: () => void;
}) {
  const colors = useThemeColors();
  const group = groups[entry.group];
  const detail = [
    entry.state === "error" ? "出错" : entry.kind,
    entry.progress === null ? undefined : `${entry.progress}%`,
    entry.parent && `来自 ${entry.parent.address}`,
  ].filter(Boolean);
  return (
    <Card className="gap-2" pad="md" testID={`inbox-entry-${entry.reference.address}`}>
      <Row
        size="sm"
        label="终端"
        mono={false}
        value={
          <Text selectable style={{ color: colors.mutedForeground }}>
            {entry.reference.address}
          </Text>
        }
        trailing={<Tag tone={group.tone}>{group.label}</Tag>}
      />
      {entry.message && <Text style={{ color: colors.foreground }}>{entry.message}</Text>}
      {detail.length > 0 && (
        <Text style={{ color: colors.mutedForeground }}>{detail.join(" · ")}</Text>
      )}
      {entry.state === "blocked" && !entry.request && (
        <Text style={{ color: colors.warning }}>请求身份无法核对，可打开终端确认。</Text>
      )}
      <Button
        variant="secondary"
        size="regular"
        full
        accessibilityLabel={`查看待处理事项 ${entry.title}`}
        disabled={disabled}
        onPress={onOpen}
      >
        {entry.title}
      </Button>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: 16 },
});
