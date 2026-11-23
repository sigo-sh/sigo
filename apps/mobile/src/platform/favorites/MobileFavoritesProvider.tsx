import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { StatePanel } from "../../ui";
import { hydrateMobileFavorites } from "./hydrateMobileFavorites";
import { bindMobileFavorites } from "./mobileFavorites";
import { UserFavoritesRuntime } from "./UserFavoritesRuntime";

/** Mobile 收藏装配点：仅负责按 network 注入 AsyncStorage 并等待 hydration。 */
export function MobileFavoritesProvider({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement | null {
  const { t } = useLingui();
  const [boot, setBoot] = useState<"loading" | "failed" | "ready">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    void hydrateMobileFavorites()
      .then(bindMobileFavorites)
      .then((unsubscribe) => {
        if (!active) unsubscribe();
        else {
          dispose = unsubscribe;
          setBoot("ready");
        }
      })
      .catch(() => {
        if (active) setBoot("failed");
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [attempt]);

  if (boot === "failed")
    return (
      <View className="flex-1 bg-background">
        <StatePanel
          testID="favorites-bootstrap-error"
          fill
          message={t`Could not load favorites on this device.`}
          retryLabel={t`Try again`}
          onRetry={() => {
            setBoot("loading");
            setAttempt((value) => value + 1);
          }}
        />
      </View>
    );

  return boot === "ready" ? (
    <>
      <UserFavoritesRuntime />
      {children}
    </>
  ) : null;
}
