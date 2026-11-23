/**
 * 右上角当前运营人员（照 `web-ops-identity` 稿，SIGLA-2344；ADR-0283 §4 §5）：
 * 显示名 + 运营角色 + 登录邮箱（`auth/me`，ADR-0369 §3）+ Sign out。
 */
import { Button } from "@sigla/uikit/ui/button";

import { OPERATOR_ROLE_LABEL, type OpsMeWire } from "../platform/opsApi";
import { initialsOf } from "../platform/opsAvatar";
import { useSignOut } from "../platform/opsSession";

export function OpsIdentity({ operator }: { readonly operator: OpsMeWire }) {
  const signOut = useSignOut();
  return (
    <span className="text-foreground inline-flex items-center gap-2" data-testid="ops-identity">
      <span
        aria-hidden="true"
        className="text-caption bg-fill-2 flex size-6 shrink-0 items-center justify-center rounded-full font-semibold"
      >
        {initialsOf(operator.displayName)}
      </span>
      <span className="flex min-w-0 flex-col leading-4">
        <span className="text-body truncate font-medium">{operator.displayName}</span>
        <span className="text-caption text-muted-foreground truncate" title="Registered email">
          {operator.email}
        </span>
      </span>
      <span className="text-caption bg-fill-2 text-muted-foreground rounded-full px-2 py-px font-medium whitespace-nowrap">
        {OPERATOR_ROLE_LABEL[operator.role]}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="small"
        loading={signOut.isPending}
        onClick={() => signOut.mutate()}
      >
        Sign out
      </Button>
    </span>
  );
}
