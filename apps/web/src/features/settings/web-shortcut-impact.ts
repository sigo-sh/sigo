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
    entries.push(["terminal-search", "浏览器页面查找"], ["split-right", "收藏当前页面"]);
    entries.push(["split-down", browser === "safari" ? "加入阅读列表" : "收藏所有标签"]);
    if (browser === "firefox") entries.push(["next-attention", "浏览器下载列表"]);
  } else if (
    !apple &&
    browser === "chromium" &&
    (environment.platform === "windows" || environment.platform === "linux")
  ) {
    entries.push(["split-right", "浏览器书签管理器"]);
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
