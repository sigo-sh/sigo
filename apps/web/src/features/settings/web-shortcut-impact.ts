import {
  matchWebShortcut,
  shortcutChordLabel,
  webShortcutChord,
  type ShortcutBindingEnvironment,
  type ShortcutId,
  type ShortcutPress,
} from "@sigo/keymap";

type Impact = { action: ShortcutId; browserAction: string; chord: string };

/** 已确认的浏览器默认，仅作预览，不改变实际快捷键的保留或派发。 */
export function isDesktopMacBrowser(
  environment: ShortcutBindingEnvironment,
  platform: string,
  maxTouchPoints: number,
): boolean {
  return environment.platform === "macos" && !(platform === "MacIntel" && maxTouchPoints > 1);
}

export function webShortcutImpacts(
  environment: ShortcutBindingEnvironment,
  desktopMac: boolean,
): Impact[] {
  if (environment.host !== "web") return [];
  const { browser, apple } = environment;
  const known = browser === "chromium" || browser === "firefox" || browser === "safari";
  const entries: Array<[ShortcutId, string]> = [];
  if (apple && desktopMac && known) {
    entries.push(
      ["terminal-search", "browser Find in page"],
      ["split-right", "bookmark current page"],
    );
    entries.push([
      "split-down",
      browser === "safari" ? "add to Reading List" : "bookmark all tabs",
    ]);
    if (browser === "firefox") entries.push(["next-attention", "browser Downloads"]);
  } else if (
    !apple &&
    browser === "chromium" &&
    (environment.platform === "windows" || environment.platform === "linux")
  ) {
    entries.push(["split-right", "browser Bookmark Manager"]);
  }
  return entries.flatMap(([action, browserAction]) => {
    const chord = webShortcutChord(action, apple ?? false);
    return chord
      ? [{ action, browserAction, chord: shortcutChordLabel(chord, apple ? "macos" : "linux") }]
      : [];
  });
}

export function webShortcutImpact(
  environment: ShortcutBindingEnvironment,
  press: ShortcutPress,
  desktopMac: boolean,
): string | undefined {
  const matched = matchWebShortcut(
    press,
    environment.apple ?? false,
    environment.layout?.get(press.code),
  );
  return webShortcutImpacts(environment, desktopMac).find(({ action }) => action === matched)
    ?.browserAction;
}
