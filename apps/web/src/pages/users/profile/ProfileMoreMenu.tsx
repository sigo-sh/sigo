// 他人主页「更多」：分享链接 + 屏蔽 / 取消屏蔽（稿 web-profile 菜单；举报待治理流程，本版不放）。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MoreHorizontal } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { toast } from "@sigla/uikit/ui/sonner";
import { useUserBlock } from "@sigla/users";

import { usePublicUserSharing } from "./usePublicUserSharing";

export function ProfileMoreMenu({
  userId,
  username,
  apiOrigin,
  canBlock,
}: {
  readonly userId: string;
  readonly username: string;
  readonly apiOrigin: string | null;
  /** 已登录且身份校验通过才允许屏蔽；访客只有分享。 */
  readonly canBlock: boolean;
}) {
  const { t } = useLingui();
  const sharing = usePublicUserSharing(userId);
  const block = useUserBlock(apiOrigin, userId, canBlock);
  const [confirming, setConfirming] = useState(false);
  const blocked = block.query.data?.isBlocked === true;
  const failed = () => toast.error(t`Couldn’t update the block. Try again.`);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="regular"
            iconOnly
            aria-label={t`More`}
            data-testid="public-user-more"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            data-testid="public-user-share-menu"
            onSelect={() => {
              void sharing.share().then(() => undefined);
            }}
          >
            <Trans>Share profile</Trans>
          </DropdownMenuItem>
          {canBlock && block.query.data !== undefined && (
            <DropdownMenuItem
              variant="destructive"
              data-testid="public-user-block"
              onSelect={() => {
                if (blocked) void block.unblock().catch(failed);
                else setConfirming(true);
              }}
            >
              {blocked ? <Trans>Unblock @{username}</Trans> : <Trans>Block @{username}</Trans>}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Block @{username}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                @{username} won’t be able to follow you, and any follow between you is removed.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="public-user-block-confirm"
              onClick={() => {
                void block.block().catch(failed);
              }}
            >
              <Trans>Block</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
