/**
 * 「新建群」（SIGLA-2289 曳光弹；私密群 SIGLA-2307）：问群名 + 可见性（公开 / 私密），私密群可要求审批。
 * 公开群直接加入；私密群只能经邀请链接进，开启审批后链接生成入群申请。视觉钉稿后照稿还原（SIGLA-2318）。
 */
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useCreateGroup } from "@sigla/social";
import { GROUP_NAME_MAX_LENGTH, normalizeGroupName } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

type Visibility = "public" | "private";

export function NewGroupDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [approvalRequired, setApprovalRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const creation = useCreateGroup();
  const valid = normalizeGroupName(name) !== null;

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setVisibility("public");
      setApprovalRequired(false);
      setError(null);
    }
    onOpenChange(next);
  };
  const submit = async () => {
    const result = await creation.create(name, { visibility, approvalRequired });
    if ("error" in result) {
      setError(
        result.error === "USERNAME_REQUIRED"
          ? t`Set a username before creating a group.`
          : result.error === "INVALID_GROUP_NAME"
            ? t`Use 1–40 visible characters.`
            : result.error === "PROTECTED_GROUP_NAME"
              ? t`This name isn’t available.`
              : t`Couldn’t create the group. Try again.`,
      );
      return;
    }
    close(false);
    void navigate({
      to: "/$locale/groups/$groupId",
      params: { locale, groupId: result.groupId },
    });
  };

  const visibilityOption = (value: Visibility, label: string, hint: string) => (
    <Button
      type="button"
      role="radio"
      aria-checked={visibility === value}
      data-testid={`new-group-visibility-${value}`}
      variant="outline"
      onClick={() => {
        setVisibility(value);
        if (value === "public") setApprovalRequired(false);
      }}
      className={cn(
        "rounded-control h-auto flex-col items-start px-3 py-2 text-left",
        visibility === value ? "border-primary bg-primary/10" : "border-border hover:bg-fill",
      )}
    >
      <span className="text-label block font-medium">{label}</span>
      <span className="text-muted-foreground text-caption block">{hint}</span>
    </Button>
  );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="sm">
        <DialogTitle>{t`New group`}</DialogTitle>
        <DialogDescription>
          {visibility === "public"
            ? t`Anyone with the link can read and join a public group.`
            : t`Only people with an invite link can join a private group.`}
        </DialogDescription>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && !creation.pending) void submit();
          }}
        >
          <Field data-invalid={error !== null}>
            <FieldLabel htmlFor="new-group-name">{t`Group name`}</FieldLabel>
            <Input
              id="new-group-name"
              value={name}
              maxLength={GROUP_NAME_MAX_LENGTH * 2}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              data-testid="new-group-name"
            />
            {error !== null && <FieldError>{error}</FieldError>}
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-label font-medium">{t`Visibility`}</span>
            <div role="radiogroup" aria-label={t`Visibility`} className="grid grid-cols-2 gap-2">
              {visibilityOption("public", t`Public`, t`Anyone can join`)}
              {visibilityOption("private", t`Private`, t`Invite link only`)}
            </div>
          </div>
          {visibility === "private" && (
            <label className="flex items-start gap-2">
              <Checkbox
                checked={approvalRequired}
                onCheckedChange={(checked) => setApprovalRequired(checked === true)}
                data-testid="new-group-approval"
                className="mt-0.5"
              />
              <span className="text-label">
                {t`Require approval`}
                <span className="text-muted-foreground text-caption block">
                  {t`People who use the link ask to join; a moderator approves.`}
                </span>
              </span>
            </label>
          )}
          <DialogFooter>
            <Button
              type="submit"
              variant="primary"
              disabled={!valid}
              loading={creation.pending}
              data-testid="new-group-create"
            >
              {t`Create group`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
