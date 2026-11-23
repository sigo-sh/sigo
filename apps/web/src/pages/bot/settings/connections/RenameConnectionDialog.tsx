// 改连接别名（ADR-0295 §4，SIGLA-2393）：`[a-z0-9-]{1,32}`、同 connector 内唯一；改名会改系统提示，bot 从下一条消息起看到新名字。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRenameConnection, type ConnectionView } from "@sigla/connectors";
import { CONNECTION_ALIAS_PATTERN, ConnectorsApiError } from "@sigla/connectors/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

export function RenameConnectionDialog({
  session,
  connection,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" data-testid="bot-connection-rename-dialog">
        {/* 每次打开重挂表单：上次没保存的草稿不跨开合残留 */}
        {open ? (
          <RenameForm session={session} connection={connection} onOpenChange={onOpenChange} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({
  session,
  connection,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const rename = useRenameConnection(session);
  const [alias, setAlias] = useState(connection.alias);
  const valid = CONNECTION_ALIAS_PATTERN.test(alias);
  const taken =
    rename.error instanceof ConnectorsApiError && rename.error.failure === "alias_taken";

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate(
      { connectionId: connection.connectionId, alias },
      { onSuccess: () => onOpenChange(false) },
    );
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Rename this account`}</DialogTitle>
        <DialogDescription>{t`Bots see the new name from their next message.`}</DialogDescription>
      </DialogHeader>
      <Field data-invalid={!valid || taken}>
        <FieldLabel htmlFor="connection-rename-alias">{t`Name`}</FieldLabel>
        <Input
          id="connection-rename-alias"
          data-testid="bot-connection-rename-alias"
          value={alias}
          maxLength={32}
          autoComplete="off"
          onChange={(event) => setAlias(event.target.value)}
        />
        <FieldDescription>{t`Lowercase letters, numbers and dashes.`}</FieldDescription>
        {taken ? (
          <FieldError>{t`Another account already uses this name.`}</FieldError>
        ) : !valid ? (
          <FieldError>{t`Use 1–32 lowercase letters, numbers or dashes.`}</FieldError>
        ) : rename.isError ? (
          <FieldError>{t`Couldn’t rename the account. Please try again.`}</FieldError>
        ) : null}
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="bot-connection-rename-submit"
          disabled={!valid}
          loading={rename.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
