import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
} from "../../ui/index.ts";
import { AppleRevokeError, deleteAccount, StaleSessionError } from "./account-api.ts";
import { accountSessionQuery } from "./account-session.ts";

// 删除账号：没有对应画板，按 WebEnvironments 的列表页风格放在「我的电脑」底部，确认用组件库的 AlertDialog。
// 删号只动云端：电脑上已信任的设备留在环境本机，电脑上会提示「账号已解除」，由用户决定是否撤销。

function consequence(environments: number | undefined) {
  if (environments === undefined) return "All computers on your account will be unlinked";
  if (environments === 0) return "No computers are linked to your account yet";
  return environments === 1
    ? "1 computer will be unlinked"
    : `${environments} computers will be unlinked`;
}

export function DeleteAccountSection({
  service,
  name,
  environments,
}: {
  service: URL;
  name: string;
  /** Number of computers on the account; undefined before loaded. */
  environments: number | undefined;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const removal = useMutation({
    mutationFn: () => deleteAccount(service),
    onSuccess: async () => {
      client.setQueryData(accountSessionQuery(service).queryKey, null);
      await navigate({ to: "/login", state: { accountNotice: "account-deleted" } });
    },
  });
  return (
    <section
      aria-labelledby="delete-account-title"
      className="flex flex-col items-start gap-2 border-t border-line pt-5"
    >
      <h2 id="delete-account-title" className="m-0 text-body-lg font-semibold text-fg">
        Delete account
      </h2>
      <p className="m-0 text-body-sm">
        All computers on your account will be unlinked and sign-in records will be deleted. This
        cannot be undone. Trusted devices on your computers are not affected.
      </p>
      <AlertDialog onOpenChange={(open) => open || removal.reset()}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" size="small" className="text-danger">
            Delete account…
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete account {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {consequence(environments)}, and no device will be able to open them through this
              account. Trusted devices on your computers can still access them, and those computers
              will show "Account unlinked". This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removal.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {removal.error instanceof StaleSessionError
                  ? "To confirm it's you, please sign out, sign back in, and try deleting your account again."
                  : removal.error instanceof AppleRevokeError
                    ? "Unable to revoke Apple sign-in authorization right now. Your account was not deleted. Please try again later."
                    : "Failed to delete account. Please try again."}
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removal.isPending}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              loading={removal.isPending}
              onClick={() => removal.mutate()}
            >
              Delete account
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
