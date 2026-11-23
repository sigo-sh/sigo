import {
  isEnvironmentKey,
  isRelayId,
  readRelayOrigin,
} from "@herdbeat/relay/contract";

import { desktopWorkbench } from "./desktop-workbench.js";

const location = new URL(window.location.href);
export const relayOrigin = desktopWorkbench
  ? undefined
  : readRelayOrigin(location.searchParams.get("relay"));
const id = location.searchParams.get("remote");
export const remoteEnvironment = relayOrigin && isRelayId(id) ? id : undefined;
export const isRelayPage =
  !desktopWorkbench && location.searchParams.has("relay");

function pinStorageKey(relay: URL, environment: string) {
  return `herdbeat-pin:${relay.origin}:${environment}`;
}

function readSetupKey() {
  if (!relayOrigin || !remoteEnvironment || !location.hash.startsWith("#pin="))
    return;
  const pin = new URLSearchParams(location.hash.slice(1)).get("pin");
  location.hash = "";
  history.replaceState(null, "", location);
  if (!isEnvironmentKey(pin)) return;

  const storageKey = pinStorageKey(relayOrigin, remoteEnvironment);
  const saved = localStorage.getItem(storageKey);
  if (isEnvironmentKey(saved)) return saved === pin ? undefined : pin;
  localStorage.setItem(storageKey, pin);
}

export const offeredKey = readSetupKey();

if (relayOrigin && remoteEnvironment) {
  window.addEventListener("hashchange", () => {
    if (window.location.hash.startsWith("#pin=")) window.location.reload();
  });
}

export function confirmEnvironmentKey(replace: boolean) {
  if (replace && offeredKey && relayOrigin && remoteEnvironment)
    localStorage.setItem(
      pinStorageKey(relayOrigin, remoteEnvironment),
      offeredKey,
    );
  window.location.replace(location.href);
}

export function pinnedKey(relay: URL, environment: string) {
  const pin = localStorage.getItem(pinStorageKey(relay, environment));
  return isEnvironmentKey(pin) ? pin : undefined;
}

export const environmentKey =
  relayOrigin && remoteEnvironment && pinnedKey(relayOrigin, remoteEnvironment);

export function accountKey(relay: URL) {
  return sessionStorage.getItem("herdbeat-cloud:" + relay.origin);
}

export function saveAccountKey(relay: URL, credential: string) {
  sessionStorage.setItem("herdbeat-cloud:" + relay.origin, credential);
}

export function relayHref(relay: URL, environment?: string, path = "/") {
  const url = new URL(path, window.location.origin);
  url.searchParams.set("relay", relay.origin);
  if (environment) url.searchParams.set("remote", environment);
  return url.pathname + url.search;
}

export function environmentHref(path: string) {
  return relayOrigin && remoteEnvironment
    ? relayHref(relayOrigin, remoteEnvironment, path)
    : path;
}

export function deviceKeyScope() {
  return relayOrigin && remoteEnvironment
    ? `device:${relayOrigin.origin}:${remoteEnvironment}:${environmentKey}`
    : "device";
}
