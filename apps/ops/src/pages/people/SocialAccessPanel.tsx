/**
 * 用户详情右栏「Social access」（照 `web-ops-users` 稿，SIGLA-2345；ADR-0282 §8、ADR-0283 §5 §6）：
 * 撤权状态（到期 / 剩余 / 谁 / 起点与来源举报 / 原因）+ 撤权 / 解除。reviewer 只给 1 / 7 / 30 天、看不到 Lift；
 * lead 及以上多一档 No end date 并能解除。撤权中不改期限（要改先解除再撤）。运营账号也能被撤权，弹窗多一行提示。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  OPERATOR_ROLE_LABEL,
  opsErrorCode,
  type OpsMeWire,
  type OpsUserDetailWire,
} from "../../platform/opsApi";
import { actorNameOf, REASON_LABEL } from "../../platform/opsLabels";
import {
  canSuspendIndefinitely,
  suspendDurationsFor,
  suspendLimitText,
} from "../../platform/opsRoles";
import { shortDate, stampUtc, timeLeftLabel } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { OpsActionDialog, type OpsActionCopy } from "../../shell/OpsActionDialog";
import { OpsIcon } from "../../shell/OpsIcon";
import { useSocialSuspension } from "./usePeople";

export function SocialAccessPanel({
  detail,
  self,
}: {
  readonly detail: OpsUserDetailWire;
  readonly self: OpsMeWire;
}) {
  const nowMs = useNow();
  const [dialog, setDialog] = useState<"suspend" | "lift" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suspension = useSocialSuspension(detail.user.userId);
  const lead = canSuspendIndefinitely(self.role);
  const { suspension: state, names, user } = detail;
  const handle = user.username === null ? user.userId : `@${user.username}`;
  const by = state.by === null ? null : actorNameOf(names, state.by);

  const facts: { label: string; value: string }[] = [];
  if (state.active && state.until !== null)
    facts.push({
      label: "Time left",
      value: timeLeftLabel(Date.parse(state.until), nowMs, "days"),
    });
  if (by !== null)
    facts.push({
      label: "By",
      value: state.byRole === null ? by : `${by} · ${OPERATOR_ROLE_LABEL[state.byRole]}`,
    });
  if (state.suspendedAt !== null)
    facts.push({
      label: "Started",
      value: `${stampUtc(state.suspendedAt)}${state.reportId === null ? "" : ` · from report ${state.reportId.slice(0, 10)}`}`,
    });
  if (state.reason !== null)
    facts.push({
      label: "Reason",
      value: `${REASON_LABEL[state.reason] ?? state.reason}${state.note === null ? "" : ` · “${state.note}”`}`,
    });

  const copy: OpsActionCopy | null =
    dialog === "suspend"
      ? {
          title: `Suspend ${handle}’s social access?`,
          body: "Read-only in every DM and group on Sigla. Trading isn’t affected.",
          targetLabel: "User",
          target: `${user.displayName ?? handle} · ${handle}`,
          confirm: "Suspend",
          destructive: true,
          reason: "scam",
          notePlaceholder: "What did you see? This goes into the audit log.",
          foot: "They get a notice with the reason category, how long it lasts and how to appeal.",
          durations: {
            options: suspendDurationsFor(self.role),
            initial: "7d",
            caption: suspendLimitText(self.role, "reviewers"),
          },
          ...(detail.operator === null
            ? {}
            : {
                info: "This is an operator account. To remove operator powers, disable the operator in Operators.",
              }),
        }
      : dialog === "lift"
        ? {
            title: `Lift ${handle}’s suspension?`,
            body: "They can post, react and join groups again right away.",
            targetLabel: "Suspension",
            target: `${state.until === null ? "No end date" : `Until ${shortDate(state.until)}`}${by === null ? "" : ` · by ${by}`}`,
            confirm: "Lift suspension",
            destructive: false,
            notePlaceholder: "Why are you lifting it? This goes into the audit log.",
            foot: "Logged to the audit trail under your name. Messages blocked during the suspension aren’t sent.",
          }
        : null;

  const close = () => {
    setDialog(null);
    setError(null);
  };

  return (
    <aside
      aria-label="Social access"
      data-thin-scroll
      className="border-hair pr-page-x flex w-[340px] shrink-0 flex-col gap-4 overflow-y-auto border-l pt-5 pb-8 pl-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-title m-0 font-semibold">Social access</h2>
        <span className="text-caption text-muted-foreground">
          A suspension makes every DM and group read-only. They can’t post, react, create or join
          groups. Trading isn’t affected.
        </span>
      </div>
      <div
        role="status"
        className={cn(
          "rounded-container flex gap-2.5 p-3",
          state.active
            ? "bg-destructive/8 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-destructive)_24%,transparent)]"
            : "shadow-[inset_0_0_0_1px_var(--color-hair)]",
        )}
      >
        <OpsIcon
          name={state.active ? "lock" : "check"}
          size={14}
          strokeWidth={2}
          className={cn("mt-0.5 shrink-0", state.active ? "text-destructive" : "text-success")}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-label font-semibold">
            {!state.active
              ? "Not suspended"
              : state.until === null
                ? "Suspended · no end date"
                : `Suspended until ${stampUtc(state.until)}`}
          </span>
          {state.active ? (
            <dl className="m-0 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1">
              {facts.map((fact) => (
                <div key={fact.label} className="contents">
                  <dt className="text-caption text-muted-foreground">{fact.label}</dt>
                  <dd className="text-caption m-0 min-w-0 [overflow-wrap:anywhere]">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <span className="text-caption text-muted-foreground">
              They can post, react and join groups.
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {!state.active && (
          <Button
            type="button"
            variant="outline"
            size="small"
            className="text-destructive w-full"
            onClick={() => setDialog("suspend")}
          >
            Suspend social access…
          </Button>
        )}
        {state.active && lead && (
          <Button
            type="button"
            variant="outline"
            size="small"
            className="w-full"
            onClick={() => setDialog("lift")}
          >
            Lift suspension…
          </Button>
        )}
        <span className="text-caption text-muted-foreground">
          {!state.active
            ? lead
              ? "Leads and access admins can also suspend with no end date."
              : suspendLimitText(self.role, "you")
            : lead
              ? "Lifting takes effect at once. Their open connections get posting back."
              : "Only a lead or access admin can lift or change a suspension."}
        </span>
      </div>
      {copy !== null && (
        <OpsActionDialog
          copy={copy}
          pending={suspension.isPending}
          error={error}
          onCancel={close}
          onConfirm={(input) => {
            setError(null);
            suspension.mutate(
              dialog === "suspend"
                ? {
                    suspended: true,
                    reason: input.reason ?? "other",
                    note: input.note,
                    durationSeconds: input.durationSeconds,
                  }
                : { suspended: false, note: input.note },
              {
                onSuccess: () => {
                  toast.success(
                    dialog === "suspend" ? "Social access suspended." : "Suspension lifted.",
                  );
                  close();
                },
                onError: (cause) => setError(`Couldn’t save (${opsErrorCode(cause)}).`),
              },
            );
          }}
        />
      )}
    </aside>
  );
}
