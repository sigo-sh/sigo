/** 群详情各动作的确认弹窗文案（照 `web-ops-group` 稿，SIGLA-2345）：处置类带原因类别，其余只要备注。 */
import type { OpsGroupLabel, OpsGroupStaffWire } from "../../platform/opsApi";
import { LABEL_NAME } from "../../platform/opsGroupAudit";
import { actorNameOf, handleOf } from "../../platform/opsLabels";
import { shortDate } from "../../platform/opsTime";
import type { OpsActionCopy } from "../../shell/OpsActionDialog";
import type { GroupModel } from "./groupModel";

export type GroupDialog =
  | { readonly kind: "add_label"; readonly label: OpsGroupLabel }
  | { readonly kind: "remove_label"; readonly label: OpsGroupLabel }
  | { readonly kind: "takedown" }
  | { readonly kind: "undo_takedown" }
  | { readonly kind: "appoint" }
  | { readonly kind: "revoke"; readonly staff: OpsGroupStaffWire };

export function dialogCopy(
  dialog: GroupDialog | null,
  context: {
    readonly model: GroupModel;
    readonly target: string;
    readonly createFoot: string;
    readonly ownerFoot: string;
  },
): OpsActionCopy | null {
  if (dialog === null) return null;
  const { model, target, createFoot, ownerFoot } = context;
  const logged = "Logged to the group audit under your name.";
  const note = "What did you see? This goes into the audit log.";
  switch (dialog.kind) {
    case "add_label":
      if (dialog.label === "official")
        return {
          title: "Add the Official label?",
          body: "Shows an Official label on the group page and in discovery.",
          targetLabel: "Group",
          target,
          confirm: "Add label",
          destructive: false,
          notePlaceholder: "Why is this group official? This goes into the audit log.",
          foot: logged + createFoot,
        };
      return {
        title:
          dialog.label === "scam"
            ? "Label this group as Scam?"
            : "Label this group as Impersonation?",
        body: "Members see a red warning at the top. It leaves discovery and search, and joining asks to confirm first.",
        targetLabel: "Group",
        target,
        confirm: dialog.label === "scam" ? "Add Scam label" : "Add label",
        destructive: true,
        reason: dialog.label,
        notePlaceholder: note,
        foot: ownerFoot + createFoot,
      };
    case "remove_label":
      return {
        title: `Remove the ${LABEL_NAME[dialog.label]} label?`,
        body:
          dialog.label === "official"
            ? "The Official label disappears from the group page and discovery."
            : "The warning goes away. It comes back to discovery and search if it isn’t taken down.",
        targetLabel: "Group",
        target,
        confirm: "Remove label",
        destructive: false,
        notePlaceholder: "Why are you removing it? This goes into the audit log.",
        foot: logged + createFoot,
      };
    case "takedown":
      return {
        title: `Take down ${model.name}?`,
        body: "Read-only for everyone right away, gone from discovery and search, and the group page says “Taken down by Sigla”. Members can read history for 30 days, then it’s deleted.",
        targetLabel: "Group",
        target: `${model.name} · ${model.memberCount.toLocaleString("en-US")} members · owner ${model.ownerId === null ? "—" : handleOf(model.names, model.ownerId)}`,
        confirm: "Take down",
        destructive: true,
        reason: "scam",
        notePlaceholder: note,
        foot: "The owner gets a notice and can appeal within 7 days. Roles and settings stay as they are.",
      };
    case "undo_takedown":
      return {
        title: "Undo the takedown?",
        body: "Members can post again and the deletion is cancelled. Labels stay as they are.",
        targetLabel: "Group",
        target:
          model.takedown === null
            ? model.name
            : `${model.name} · taken down ${shortDate(model.takedown.at)}${model.takedown.by === null ? "" : ` by ${actorNameOf(model.names, model.takedown.by)}`}`,
        confirm: "Undo takedown",
        destructive: false,
        notePlaceholder: "Why are you undoing it? This goes into the audit log.",
        foot: logged,
      };
    case "appoint":
      return {
        title: "Appoint a moderator",
        body: "They can remove and hold messages, time out for up to 7 days and handle this group’s reports. They can’t ban or change settings.",
        targetLabel: "Group",
        target,
        confirm: "Appoint",
        destructive: false,
        member: {
          caption: "Must already be a member of this group.",
        },
        notePlaceholder: "Why this member? This goes into the audit log.",
        foot: logged,
      };
    case "revoke": {
      const handle = handleOf(model.names, dialog.staff.userId);
      return {
        title: `Remove ${handle} as moderator?`,
        body: "They stay a member and lose moderator tools right away.",
        targetLabel: "Moderator",
        target: `${handle} in ${model.name}`,
        confirm: "Revoke",
        destructive: true,
        notePlaceholder: "Why are you removing them? This goes into the audit log.",
        foot: logged,
      };
    }
  }
}
