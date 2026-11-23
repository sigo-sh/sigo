import { useSyncExternalStore } from "react";

const CARDS_MEDIA_QUERY = "(max-width: 1000px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(CARDS_MEDIA_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(CARDS_MEDIA_QUERY).matches;
}

function getServerSnapshot() {
  return false;
}

export function useLeaderboardCards() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
