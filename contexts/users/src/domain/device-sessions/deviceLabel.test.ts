import { describe, expect, it } from "vitest";

import { deviceLabelFromUserAgent } from "./deviceLabel";

describe("deviceLabelFromUserAgent（确认面与设备列表上的设备名）", () => {
  it.each([
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
      "web",
      "Chrome on macOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0",
      "web",
      "Edge on Windows",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:139.0) Gecko/20100101 Firefox/139.0",
      "web",
      "Firefox on Linux",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
      "web",
      "Safari on macOS",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Sigla/1.0.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36",
      "desktop",
      "Sigla Desktop on macOS",
    ],
    ["", "web", "Browser"],
  ] as const)("%s → %s", (ua, client, label) => {
    expect(deviceLabelFromUserAgent(ua, client)).toBe(label);
  });
});
