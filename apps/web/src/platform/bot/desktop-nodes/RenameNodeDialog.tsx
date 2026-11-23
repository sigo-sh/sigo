// 电脑改名（SIGLA-2258，规格 `docs/bot/desktop-node.md` §2 / §10.1，ADR-0261 §4）：三端可改，所有者内唯一。
// 重名不报错——服务端按接入时同一套规则自动加序号，回实际生效的名字，弹窗关掉后列表随新名刷新。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRenameDesktopNode, type DesktopNodeView } from "@sigla/execution-target";
import { DESKTOP_NODE_NAME_MAX } from "@sigla/execution-target/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

export function RenameNodeDialog({
  session,
  node,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly node: DesktopNodeView;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" data-testid="bot-settings-node-rename-dialog">
        {/* 每次打开重挂表单：上次没保存的草稿不跨开合残留 */}
        {open ? <RenameForm session={session} node={node} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({
  session,
  node,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly node: DesktopNodeView;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const rename = useRenameDesktopNode(session);
  const [name, setName] = useState(node.name);
  const trimmed = name.trim();
  const valid = trimmed.length > 0 && trimmed.length <= DESKTOP_NODE_NAME_MAX;

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate({ nodeId: node.nodeId, name: trimmed }, { onSuccess: () => onOpenChange(false) });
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
        <DialogTitle>{t`Rename this computer`}</DialogTitle>
        <DialogDescription>
          {t`Your bots use this name to pick the computer, and every card shows it.`}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="node-rename-name">{t`Name`}</FieldLabel>
          <Input
            id="node-rename-name"
            data-testid="bot-settings-node-rename-name"
            value={name}
            maxLength={DESKTOP_NODE_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {rename.isError ? (
          <FieldError>{t`Couldn’t rename the computer. Please try again.`}</FieldError>
        ) : null}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="bot-settings-node-rename-submit"
          disabled={!valid}
          loading={rename.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
