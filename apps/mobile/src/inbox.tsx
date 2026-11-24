import type { InboxTarget } from "@herdbeat/notifications/contract";
import {
  type TerminalInbox,
  type TerminalReference,
} from "@herdbeat/terminals/contract";
import { useEffect, useEffectEvent, useState } from "react";
import { Button, ScrollView, StyleSheet, Text, View } from "react-native";
import { EnvironmentError, listInbox, openInboxItem } from "./environment-api";
import { enablePush } from "./push-notifications";

const messages = {
  handled: "这项请求已处理。",
  superseded: "这项请求已被新请求替代。",
  unverifiable: "无法核对原请求的身份。请从待处理列表打开终端确认。",
  terminal_unavailable: "原终端已结束或失效。",
  core_unavailable: "暂时无法连接此 core，请重试。",
};

export function InboxScreen({
  origin,
  initialTarget,
  active,
  openTerminal,
}: {
  origin: string;
  initialTarget?: InboxTarget;
  active: boolean;
  openTerminal: (reference: TerminalReference) => void;
}) {
  const [target, setTarget] = useState(initialTarget);
  const [entries, setEntries] = useState<TerminalInbox["entries"]>();
  const [notice, setNotice] = useState("");
  const [pushNotice, setPushNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [registration, setRegistration] = useState<AbortController>();
  const navigate = useEffectEvent(openTerminal);

  useEffect(() => {
    if (!active || registration) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setLoading(true);
      setNotice("");
      try {
        if (target) {
          const result = await openInboxItem(origin, target, signal);
          if (signal.aborted) return;
          if (result.status === "current") {
            navigate(result.reference);
            return;
          }
          setNotice(messages[result.status]);
          if (result.status === "core_unavailable") return;
        }
        const inbox = await listInbox(origin, signal);
        if (!signal.aborted) setEntries(inbox);
      } catch (error) {
        if (signal.aborted) return;
        setNotice(
          error instanceof EnvironmentError && error.status === 401
            ? "此设备需要重新配对。"
            : error instanceof EnvironmentError && error.status === 404
              ? "此提醒已失效。"
              : "暂时无法读取待处理事项，请重试。",
        );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [active, attempt, origin, registration, target]);

  useEffect(() => () => registration?.abort(), [registration]);

  async function register() {
    if (registration) return;
    const controller = new AbortController();
    setRegistration(controller);
    setPushNotice("");
    try {
      const result = await enablePush(origin, controller.signal);
      if (!controller.signal.aborted)
        setPushNotice(
          result === "enabled" ? "已登记加密提醒。" : "此设备未允许通知。",
        );
    } catch {
      if (!controller.signal.aborted)
        setPushNotice("无法登记提醒，请检查设备通知设置和环境连接。");
    } finally {
      setRegistration(undefined);
    }
  }

  function reload() {
    if (!target || !entries) setAttempt((value) => value + 1);
    else setTarget(undefined);
  }

  const busy = loading || !!registration || !active;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text selectable>{origin}</Text>
      {notice && <Text accessibilityRole="alert">{notice}</Text>}
      {loading && (
        <Text accessibilityLiveRegion="polite">
          {target ? "正在核实请求…" : "正在读取待处理事项…"}
        </Text>
      )}
      {entries?.length === 0 && <Text>当前没有待处理事项。</Text>}
      {entries?.map((entry) => {
        const opening =
          "request" in entry
            ? { request: entry.request }
            : { terminal: entry.terminal };
        const reference =
          "request" in opening ? opening.request.reference : opening.terminal;
        const id = JSON.stringify(opening);
        return (
          <View key={id} style={styles.entry}>
            <Text>{reference.address}</Text>
            {"terminal" in opening && (
              <Text>请求身份无法核对，可打开终端确认。</Text>
            )}
            <Button
              title={entry.title}
              accessibilityLabel={`查看待处理事项 ${entry.title}`}
              disabled={busy}
              onPress={() => {
                if (JSON.stringify(target) === id)
                  setAttempt((value) => value + 1);
                else setTarget(opening);
              }}
            />
          </View>
        );
      })}
      <Button title="刷新待处理事项" disabled={busy} onPress={reload} />
      <Button
        title="登记加密提醒"
        disabled={busy || !entries}
        onPress={() => void register()}
      />
      {pushNotice && <Text accessibilityRole="alert">{pushNotice}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  entry: {
    backgroundColor: "#fff",
    borderColor: "#c7ced9",
    borderRadius: 6,
    borderWidth: 1,
    padding: 10,
  },
});
