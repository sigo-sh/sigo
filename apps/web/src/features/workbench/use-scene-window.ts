import { watchDevicePixelRatio } from "@sigo/terminal-renderer/client";
import { useSyncExternalStore } from "react";

function watchWindow(changed: () => void) {
  window.addEventListener("resize", changed);
  const stop = watchDevicePixelRatio(changed);
  return () => {
    stop();
    window.removeEventListener("resize", changed);
  };
}

const windowPixels = () =>
  Math.round(innerWidth * devicePixelRatio) * Math.round(innerHeight * devicePixelRatio);
const serverPixels = () => 0;

const noWatch = () => () => {};

export function useSceneWindowPixels(enabled: boolean) {
  return useSyncExternalStore(
    enabled ? watchWindow : noWatch,
    enabled ? windowPixels : serverPixels,
    serverPixels,
  );
}
