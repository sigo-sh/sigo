// 降档后选保留哪几个自加 MCP server（ADR-0298 §5，SIGLA-2405；对齐 web `CustomMcpKeepDialog`）——连接页的 sheet body。超出新上限的 server
// 不删、停用；所有者没选时按添加先后保留最早的。重新升档自动恢复。
import { useState } from "react";
import { Text, useWindowDimensions } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useKeepCustomMcp, type CustomMcpServersView } from "@sigla/connectors";

import {
  Button,
  FieldError,
  SettingsGroup,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Toggle,
} from "../../../../ui";

export function CustomMcpKeepForm({
  session,
  servers,
  onDone,
}: {
  readonly session: BotOwnerSession | null | undefined;
  readonly servers: CustomMcpServersView;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const keep = useKeepCustomMcp(session);
  const max = servers.max ?? servers.used;
  const [chosen, setChosen] = useState<readonly string[]>(() =>
    servers.servers.flatMap((server) => (server.planLimited ? [] : [server.connectionId])),
  );
  return (
    <>
      <SheetHeader title={t`Choose servers to keep`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {i18n._(
            msg({
              message: `Your plan includes ${ph({ max })} custom MCP server(s). The others stay saved but paused until you upgrade.`,
            }),
          )}
        </Text>
        <SettingsGroup>
          {servers.servers.map((server, index) => {
            const checked = chosen.includes(server.connectionId);
            return (
              <SettingsRow
                key={server.connectionId}
                testID={`custom-mcp-keep-${server.connectionId}`}
                label={server.slug}
                sub={server.origin}
                last={index === servers.servers.length - 1}
                control={
                  <Toggle
                    on={checked}
                    disabled={!checked && chosen.length >= max}
                    accessibilityLabel={server.slug}
                    onChange={(next) =>
                      setChosen(
                        next
                          ? [...chosen, server.connectionId]
                          : chosen.filter((id) => id !== server.connectionId),
                      )
                    }
                  />
                }
              />
            );
          })}
        </SettingsGroup>
        {keep.isError && <FieldError>{t`Couldn’t save your choice. Please try again.`}</FieldError>}
        <Button
          testID="custom-mcp-keep-save"
          disabled={chosen.length === 0}
          loading={keep.isPending}
          onPress={() => keep.mutate(chosen, { onSuccess: onDone })}
        >
          {t`Save`}
        </Button>
      </SheetScrollView>
    </>
  );
}
