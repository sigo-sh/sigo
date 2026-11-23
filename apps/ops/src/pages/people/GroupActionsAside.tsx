/**
 * 群详情右栏动作（照 `web-ops-group` 稿，SIGLA-2345；ADR-0278 §2、ADR-0282 §4）：Labels 挂 / 摘（官方与 scam / impersonation
 * 互斥，冲突按钮禁用）、自建群的取缔 / 撤销取缔，以及一条按群类型的说明。deleted 只剩说明。
 */
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import type { OpsGroupLabel } from "../../platform/opsApi";
import { LABEL_NAME } from "../../platform/opsGroupAudit";
import { OpsIcon } from "../../shell/OpsIcon";
import type { GroupDialog } from "./groupDialogCopy";
import { takenDownOf, type GroupModel } from "./groupModel";

const LABEL_DESC: Record<OpsGroupLabel, string> = {
  official: "Official label on the group page and in discovery.",
  scam: "Red warning on the group page. Leaves discovery and search; joining asks to confirm.",
  impersonation: "Same as Scam, worded as pretending to be someone else.",
};

export function GroupActionsAside({
  model,
  onAction,
}: {
  readonly model: GroupModel;
  readonly onAction: (dialog: GroupDialog) => void;
}) {
  const virtual = model.lifecycle === "virtual";
  const deleted = model.lifecycle === "deleted";
  const archived = model.lifecycle === "archived";
  const takenDown = takenDownOf(model);
  const canWrite = !deleted;
  const has = (label: OpsGroupLabel) => model.labels.includes(label);
  return (
    <aside
      aria-label="Group actions"
      data-thin-scroll
      className="border-hair pr-page-x flex w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l pt-5 pb-8 pl-5"
    >
      {canWrite && (
        <section aria-labelledby="ops-group-labels" className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <h2 id="ops-group-labels" className="text-title m-0 font-semibold">
              Labels
            </h2>
            <span className="text-caption text-muted-foreground">
              Official can’t be combined with Scam or Impersonation.
            </span>
          </div>
          {(["official", "scam", "impersonation"] as const).map((label) => {
            const on = has(label);
            // 与服务端同一互斥（ADR-0278 §2）：官方 × 诈骗 / 冒充，诈骗 × 冒充。
            const blocker: string | null = on
              ? null
              : label === "official"
                ? has("scam") || has("impersonation")
                  ? "Remove Scam or Impersonation first"
                  : null
                : has("official")
                  ? "Remove Official first"
                  : has(label === "scam" ? "impersonation" : "scam")
                    ? `Remove ${label === "scam" ? "Impersonation" : "Scam"} first`
                    : null;
            const blocked = blocker !== null;
            const tinted =
              label === "official" ? "bg-info/14 text-info" : "bg-destructive/14 text-destructive";
            return (
              <div
                key={label}
                className="rounded-container flex items-start gap-2.5 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "text-caption rounded-full px-2 py-px font-medium",
                        on ? tinted : "bg-fill-2 text-muted-foreground",
                      )}
                    >
                      {LABEL_NAME[label]}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {on ? "On" : (blocker ?? "Off")}
                    </span>
                  </span>
                  <span className="text-caption text-muted-foreground">{LABEL_DESC[label]}</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  disabled={blocked}
                  className={cn(!on && !blocked && label !== "official" && "text-destructive")}
                  onClick={() =>
                    onAction(on ? { kind: "remove_label", label } : { kind: "add_label", label })
                  }
                >
                  {on ? "Remove" : "Add"}
                </Button>
              </div>
            );
          })}
        </section>
      )}

      {model.kind === "user" && !deleted && (
        <section aria-labelledby="ops-group-takedown" className="flex flex-col gap-2">
          <h2 id="ops-group-takedown" className="text-title m-0 font-semibold">
            Takedown
          </h2>
          <span className="text-caption text-muted-foreground">
            {takenDown
              ? "Undoing lets members post again. It comes back to discovery unless it has a Scam or Impersonation label."
              : archived
                ? "The owner dissolved this group. It’s already read-only."
                : "Read-only now, leaves discovery and search. Members can read for 30 days, then it’s deleted. You can undo it until then."}
          </span>
          <Button
            type="button"
            variant="outline"
            size="small"
            disabled={archived && !takenDown}
            className={cn("w-full", !takenDown && !archived && "text-destructive")}
            onClick={() => onAction({ kind: takenDown ? "undo_takedown" : "takedown" })}
          >
            {takenDown ? "Undo takedown…" : "Take down group…"}
          </Button>
        </section>
      )}

      <div role="note" className="rounded-container bg-fill-3 flex gap-2 px-3 py-2.5">
        <OpsIcon
          name="info"
          size={14}
          strokeWidth={2}
          className="text-muted-foreground mt-0.5 shrink-0"
        />
        <span className="text-caption">
          {deleted
            ? "This group is deleted. Its audit stays readable for 1 year from each entry."
            : model.kind === "user"
              ? "Sigla doesn’t take over self-built groups. Roles, channels and settings stay with the owner. To act on a member, use Users or a report."
              : virtual
                ? "Any action here creates the group first, from the template. Nobody gets added as a member."
                : "Operators act as admins in every auto and official group without being members. Group actions taken here are logged under your name."}
        </span>
      </div>
    </aside>
  );
}
