// 自加 MCP 的复核（ADR-0293 §4 / ADR-0295 §6，SIGLA-2405）——overlay `/bot-mcp-review?connection=&mode=`，复核与 diff 共用：
// - 缺省：已保存的逐 tool 叠加层（启用 / 级别）与备注，改了即存、不重新冻结；
// - `mode=diff`：重新探测出 diff（New 默认关、Changed 级别重置为 Send、Removed 列出），确认即重新冻结。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  useCustomMcpDiff,
  useCustomMcpServer,
  useRefreezeCustomMcp,
  useUpdateCustomMcp,
  type CustomMcpToolDraft,
  type CustomMcpToolView,
} from "@sigla/connectors";
import { CUSTOM_MCP_NOTE_MAX, enabledToolCount, toolSettingsDiff } from "@sigla/connectors/shell";

import { notify } from "../../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  Button,
  Callout,
  FieldError,
  FormScrollView,
  Header,
  LoadingPanel,
  Screen,
  StatePanel,
  TextareaField,
} from "../../../../ui";
import { useBotOwnerSession } from "../../useBotOwnerSession";
import { useCustomMcpErrorText } from "./customMcpCopy";
import { CustomMcpToolCard } from "./CustomMcpToolCard";

export function CustomMcpReviewScreen() {
  const { t } = useLingui();
  const { connection = "", mode } = useLocalSearchParams<{ connection?: string; mode?: string }>();
  return (
    <Screen surface="grouped" underHeader testID="bot-mcp-review-screen">
      <Header title={mode === "diff" ? t`Review changes` : t`Review tools`} border={false} />
      {mode === "diff" ? (
        <DiffBody connectionId={connection} />
      ) : (
        <OverlayBody connectionId={connection} />
      )}
    </Screen>
  );
}

function ToolList({
  tools,
  draft,
  setDraft,
}: {
  readonly tools: readonly CustomMcpToolView[];
  readonly draft: Readonly<Record<string, CustomMcpToolDraft>>;
  readonly setDraft: (draft: Readonly<Record<string, CustomMcpToolDraft>>) => void;
}) {
  return (
    <>
      {tools.map((tool) => (
        <CustomMcpToolCard
          key={tool.remoteName}
          tool={tool}
          value={draft[tool.remoteName] ?? { enabled: tool.enabled, level: tool.level }}
          onChange={(next) => setDraft({ ...draft, [tool.remoteName]: next })}
        />
      ))}
    </>
  );
}

function OverlayBody({ connectionId }: { readonly connectionId: string }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const server = useCustomMcpServer(session, connectionId, demand);
  const update = useUpdateCustomMcp(session, connectionId);
  const errorText = useCustomMcpErrorText();
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const view = server.data;
  if (view === undefined) {
    return server.isError ? (
      <StatePanel
        testID="bot-mcp-review-error"
        message={errorText(server.error)}
        onRetry={() => void server.refetch()}
      />
    ) : (
      <LoadingPanel testID="bot-mcp-review-loading" />
    );
  }
  const tooMany = enabledToolCount(view.tools, draft) > view.maxEnabledTools;
  return (
    <FormScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1"
      contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[12px]"
    >
      <Text className="text-body text-text-3">
        {i18n._(
          msg({
            message: `Changes apply to every bot with access to ${ph({ origin: view.origin })}. Lowering a tool’s level can only be done here.`,
          }),
        )}
      </Text>
      {view.status === "needs_review" && (
        <Callout
          tone="warning"
          title={t`Review needed`}
          testID="custom-mcp-needs-review"
          action={{
            label: t`Check for changes`,
            onPress: () =>
              router.replace({
                pathname: "/bot-mcp-review",
                params: { connection: connectionId, mode: "diff" },
              }),
          }}
        >
          {view.pendingAuthOrigin === null
            ? t`This server changed its tools. Changed tools stay off until you review them.`
            : t`This server now signs in with a different service. Its tools stay off until you review the change.`}
        </Callout>
      )}
      <TextareaField
        testID="custom-mcp-review-note"
        label={t`Your note`}
        value={note ?? view.ownerNote}
        maxLength={CUSTOM_MCP_NOTE_MAX}
        footer={t`Bots find these tools by this note, not by the server’s own descriptions.`}
        onChangeText={(text) => setNote(text.replace(/\n/g, " "))}
      />
      <ToolList tools={view.tools} draft={draft} setDraft={setDraft} />
      {tooMany && (
        <FieldError>
          {i18n._(msg({ message: `Enable at most ${ph({ max: view.maxEnabledTools })} tools.` }))}
        </FieldError>
      )}
      {update.isError && (
        <Callout tone="short" alert>
          {errorText(update.error)}
        </Callout>
      )}
      <Button
        testID="custom-mcp-review-save"
        disabled={tooMany}
        loading={update.isPending}
        onPress={() =>
          update.mutate(
            {
              ...(note === null ? {} : { ownerNote: note.trim() }),
              tools: toolSettingsDiff(view.tools, draft),
            },
            {
              onSuccess: () => {
                notify(t`Saved`, "success");
                router.back();
              },
            },
          )
        }
      >
        {t`Save`}
      </Button>
    </FormScrollView>
  );
}

function DiffBody({ connectionId }: { readonly connectionId: string }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const refresh = useCustomMcpDiff(session, connectionId, demand);
  const refreeze = useRefreezeCustomMcp(session, connectionId);
  const errorText = useCustomMcpErrorText();
  const [draft, setDraft] = useState<Readonly<Record<string, CustomMcpToolDraft>>>({});
  const diff = refresh.data;
  if (diff === undefined) {
    return refresh.isError ? (
      <StatePanel
        testID="bot-mcp-diff-error"
        message={errorText(refresh.error)}
        onRetry={() => void refresh.refetch()}
      />
    ) : (
      <LoadingPanel testID="bot-mcp-diff-loading" />
    );
  }
  const changes = diff.tools.filter((tool) => tool.change !== "unchanged");
  const tooMany = enabledToolCount(diff.tools, draft) > diff.maxEnabledTools;
  return (
    <FormScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1"
      contentContainerClassName="gap-[16px] px-gutter pb-10 pt-[12px]"
    >
      <Text className="text-body text-text-3" testID="custom-mcp-diff-summary">
        {changes.length === 0 && diff.removed.length === 0 && diff.authOriginChange === null
          ? t`Nothing changed on this server.`
          : t`New tools start off. Changed tools are reset to Send.`}
      </Text>
      {diff.authOriginChange !== null && (
        <Callout
          tone="warning"
          title={t`Sign-in service changed`}
          testID="custom-mcp-auth-origin-change"
        >
          {i18n._(
            msg({
              message: `From ${ph({ from: diff.authOriginChange.from ?? "—" })} to ${ph({ to: diff.authOriginChange.to })}. Confirm only if you trust the new service.`,
            }),
          )}
        </Callout>
      )}
      <ToolList tools={changes} draft={draft} setDraft={setDraft} />
      {diff.removed.length > 0 && (
        <View className="gap-1" testID="custom-mcp-removed">
          <Text className="text-label text-text-3">{t`Removed`}</Text>
          {diff.removed.map((tool) => (
            <Text
              key={tool.remoteName}
              className="font-mono text-body text-foreground line-through"
            >
              {tool.name}
            </Text>
          ))}
        </View>
      )}
      {tooMany && (
        <FieldError>
          {i18n._(msg({ message: `Enable at most ${ph({ max: diff.maxEnabledTools })} tools.` }))}
        </FieldError>
      )}
      {refreeze.isError && (
        <Callout tone="short" alert>
          {errorText(refreeze.error)}
        </Callout>
      )}
      <Button
        testID="custom-mcp-diff-save"
        disabled={tooMany}
        loading={refreeze.isPending}
        onPress={() =>
          refreeze.mutate(
            { snapshotHash: diff.snapshotHash, tools: toolSettingsDiff(diff.tools, draft) },
            {
              onSuccess: () => {
                notify(t`Saved`, "success");
                router.back();
              },
            },
          )
        }
      >
        {t`Confirm`}
      </Button>
    </FormScrollView>
  );
}
