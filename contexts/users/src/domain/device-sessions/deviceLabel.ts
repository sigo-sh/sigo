import type { ComputerClient } from "./deviceSession";

const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

// 顺序有意：Edge / Opera 的 UA 也含 Chrome，Chrome 的 UA 也含 Safari。
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg\//, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox\//, "Firefox"],
  [/Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
];

/** 设备名取自发起配对那一跳的 UA（ADR-0207 §3），不信客户端自报的名字。 */
export function deviceLabelFromUserAgent(ua: string, client: ComputerClient): string {
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
  const app =
    client === "desktop"
      ? "Sigla Desktop"
      : (BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? "Browser");
  return system ? `${app} on ${system}` : app;
}
