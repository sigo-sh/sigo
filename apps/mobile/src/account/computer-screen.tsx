import type { TerminalDirectory, TerminalReference } from "@herdbeat/terminals/contract";
import { useEffect, useState } from "react";

import { listTerminals } from "../environment-api.ts";
import { AccessRefused, type AccessRefusal } from "../environment/join.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import {
  Callout,
  EmptyState,
  FormScrollView,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
} from "../ui/index.ts";

// 打开一台电脑：经中继接入（已受信设备直接连接，首次打开由账号代签 grant），列出它的终端。

export const refusalMessages: Record<AccessRefusal, string> = {
  not_in_account: "这台电脑已不在你的账号里。",
  grant_rejected: "这台电脑没有接受本机的接入凭据，请返回后重试。",
  device_revoked:
    "这台手机已在电脑上被撤销。是误操作的话，在电脑上运行 herdbeat devices restore 解除后再打开。",
};

type Directory =
  | { kind: "loading" }
  | { kind: "ready"; directory: TerminalDirectory }
  | { kind: "refused"; reason: AccessRefusal }
  | { kind: "failed" };

function describeFailure(error: unknown): Directory {
  if (error instanceof AccessRefused) return { kind: "refused", reason: error.reason };
  return { kind: "failed" };
}

export function ComputerScreen({
  service,
  environmentId,
  onOpenTerminal,
}: {
  service: URL;
  environmentId: string;
  onOpenTerminal: (reference: TerminalReference) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; directory: Directory }>();
  // 重试时旧结果作废，在结果回来前显示加载中。
  const directory: Directory = result?.attempt === attempt ? result.directory : { kind: "loading" };

  useEffect(() => {
    const controller = new AbortController();
    listTerminals(relayConnectionFor(service, environmentId), controller.signal).then(
      (next) => {
        if (!controller.signal.aborted)
          setResult({ attempt, directory: { kind: "ready", directory: next } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ attempt, directory: describeFailure(error) });
      },
    );
    return () => controller.abort();
  }, [attempt, environmentId, service]);

  const retry = { label: "重试", onPress: () => setAttempt((value) => value + 1) };
  if (directory.kind === "loading")
    return (
      <FormScrollView contentContainerClassName="p-4">
        <SkeletonList
          count={3}
          accessibilityLabel="正在打开这台电脑"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      </FormScrollView>
    );
  if (directory.kind === "refused")
    return (
      <FormScrollView contentContainerClassName="p-4">
        <Callout tone="destructive" alert testID="computer-refused">
          {refusalMessages[directory.reason]}
        </Callout>
      </FormScrollView>
    );
  if (directory.kind === "failed")
    return (
      <FormScrollView contentContainerClassName="p-4">
        <Callout tone="destructive" alert action={retry} testID="computer-failed">
          暂时连不上这台电脑，请重试。
        </Callout>
      </FormScrollView>
    );

  const cores = directory.directory.cores.filter(({ terminals }) => terminals.length > 0);
  if (cores.length === 0)
    return (
      <EmptyState icon="laptop-outline" title="没有终端" text="这台电脑上还没有打开的终端。" />
    );
  return (
    <FormScrollView contentContainerClassName="p-4 gap-6">
      {cores.map((core) => (
        <SettingsGroup key={core.coreId} caption={core.coreId}>
          {core.terminals.map((terminal) => (
            <SettingsRow
              key={terminal.address}
              label={terminal.name ?? (terminal.title || terminal.address)}
              sub={`${terminal.address} · ${terminal.state === "live" ? "运行中" : "已结束"}`}
              chevron
              accessibilityRole="button"
              onPress={() =>
                onOpenTerminal({
                  environmentId: directory.directory.environmentId,
                  coreId: core.coreId,
                  address: terminal.address,
                })
              }
            />
          ))}
        </SettingsGroup>
      ))}
    </FormScrollView>
  );
}
