// 降档后选保留哪几个自加 MCP server（ADR-0298 §5，SIGLA-2405）：超出新上限的 server 不删，停用（`plan_limit`），配置、冻结清单、凭证全保留；
// 所有者没选时按添加先后保留最早的。重新升档自动恢复，不需要重新复核。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useKeepCustomMcp, type CustomMcpServersView } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

export function CustomMcpKeepDialog({
  session,
  servers,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly servers: CustomMcpServersView;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" data-testid="custom-mcp-keep-dialog">
        {open ? (
          <KeepForm session={session} servers={servers} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function KeepForm({
  session,
  servers,
  onDone,
}: {
  readonly session: BotOwnerSession;
  readonly servers: CustomMcpServersView;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const keep = useKeepCustomMcp(session);
  const max = servers.max ?? servers.used;
  const [chosen, setChosen] = useState<readonly string[]>(() =>
    servers.servers.flatMap((server) => (server.planLimited ? [] : [server.connectionId])),
  );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        keep.mutate(chosen, { onSuccess: onDone });
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Choose servers to keep`}</DialogTitle>
        <DialogDescription>
          {i18n._(
            msg({
              message: `Your plan includes ${ph({ max })} custom MCP server(s). The others stay saved but paused until you upgrade.`,
            }),
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        {servers.servers.map((server) => {
          const checked = chosen.includes(server.connectionId);
          return (
            <label
              key={server.connectionId}
              className="flex cursor-pointer items-center gap-2"
              data-testid={`custom-mcp-keep-${server.connectionId}`}
            >
              <Checkbox
                checked={checked}
                disabled={!checked && chosen.length >= max}
                onCheckedChange={(value) =>
                  setChosen(
                    value === true
                      ? [...chosen, server.connectionId]
                      : chosen.filter((id) => id !== server.connectionId),
                  )
                }
              />
              <span className="text-body font-mono">{server.slug}</span>
              <span className="text-muted-foreground text-label truncate">{server.origin}</span>
            </label>
          );
        })}
      </div>
      {keep.isError && (
        <p className="text-destructive text-label" role="alert">
          {t`Couldn’t save your choice. Please try again.`}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="custom-mcp-keep-save"
          disabled={chosen.length === 0}
          loading={keep.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
