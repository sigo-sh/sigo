import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { useWebFavorites } from "@/platform/favorites/useWebFavorites";
import { importGuestFavorites } from "@/platform/favorites/webUserFavorites";

/**
 * 本人资料页的收藏同步工具（SIGLA-1709，ADR-0205；同 Mobile 资料页的位置）：待同步修改与本机存储失败如实提示，
 * 明确导入本浏览器登录前的收藏（只加已选项，保留云端已有）。没有用户身份时不渲染。
 */
export function FavoriteSyncTools() {
  const { t } = useLingui();
  const favorites = useWebFavorites();
  const importing = useMutation({ mutationFn: importGuestFavorites });
  if (favorites.identity === null) return null;
  const runImport = () =>
    submitToast({
      loading: t`Importing favorites…`,
      run: () => importing.mutateAsync(),
      resolve: (completed) =>
        completed
          ? { tone: "success", message: t`Imported this browser’s favorites.` }
          : {
              tone: "warning",
              message: t`Import stopped because your session changed. Try again.`,
            },
      resolveError: () => t`Could not save favorites in this browser. Try again.`,
    });
  return (
    <section className="flex flex-col gap-2" data-testid="favorite-sync-tools">
      {favorites.pendingCount > 0 && (
        <Alert>
          <AlertDescription>
            <Trans>
              Favorite changes are waiting to sync. They stay in this browser until your session and
              connection are available.
            </Trans>
          </AlertDescription>
        </Alert>
      )}
      {favorites.storageFailed && (
        <Alert variant="destructive">
          <AlertDescription>
            <Trans>
              Could not save favorites in this browser. Keep this page open and try again.
            </Trans>
          </AlertDescription>
        </Alert>
      )}
      <Button
        variant="secondary"
        data-testid="favorite-import"
        loading={importing.isPending}
        disabled={!favorites.ready}
        onClick={() => void runImport()}
      >
        <Trans>Import this browser’s favorites</Trans>
      </Button>
    </section>
  );
}
