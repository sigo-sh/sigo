import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ClipboardSettings } from "./clipboard-settings.tsx";

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test("从旧版设置打开自动复制时保留退出键，重新打开设置仍生效", async () => {
  const user = userEvent.setup();
  const key = "sigo:keyboard:web:linux";
  localStorage.setItem(key, '{"version":1,"host":"web","platform":"linux","terminalExit":"F9"}');
  const { unmount } = render(<ClipboardSettings desktop={false} />);
  const control = screen.getByRole("switch", { name: "选中即复制" });
  expect(control).not.toBeChecked();
  expect(control).toHaveAccessibleDescription(
    "开启后，选中终端文本会写入系统剪贴板。此设置仅用于当前浏览器或桌面应用。",
  );

  await user.tab();
  expect(control).toHaveFocus();
  await user.keyboard(" ");
  expect(control).toBeChecked();
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
    version: 2,
    host: "web",
    platform: "linux",
    terminalExit: "F9",
    autoCopy: true,
  });

  unmount();
  render(<ClipboardSettings desktop={false} />);
  const restored = screen.getByRole("switch", { name: "选中即复制" });
  expect(restored).toBeChecked();
  await user.click(restored);
  expect(restored).not.toBeChecked();
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
    version: 2,
    host: "web",
    platform: "linux",
    terminalExit: "F9",
    autoCopy: false,
  });
});

test("桌面开关保存到桌面的 OS 偏好，浏览器配置保持关闭", async () => {
  const user = userEvent.setup();
  const { unmount } = render(<ClipboardSettings desktop />);
  await user.click(screen.getByRole("switch", { name: "选中即复制" }));
  expect(JSON.parse(localStorage.getItem("sigo:keyboard:desktop:linux") ?? "null")).toEqual({
    version: 2,
    host: "desktop",
    platform: "linux",
    autoCopy: true,
  });

  unmount();
  render(<ClipboardSettings desktop={false} />);
  expect(screen.getByRole("switch", { name: "选中即复制" })).not.toBeChecked();
  expect(localStorage.getItem("sigo:keyboard:web:linux")).toBeNull();
});

test("无法保存时说明原因并保留开关的状态和焦点", async () => {
  const user = userEvent.setup();
  const key = "sigo:keyboard:web:linux";
  const raw = '{"version":1,"host":"web","platform":"linux","terminalExit":"F12"}';
  localStorage.setItem(key, raw);
  render(<ClipboardSettings desktop={false} />);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });

  const control = screen.getByRole("switch", { name: "选中即复制" });
  await user.click(control);

  expect(control).not.toBeChecked();
  expect(control).toHaveFocus();
  expect(screen.getByRole("alert")).toHaveTextContent("无法写入本机设置");
  expect(localStorage.getItem(key)).toBe(raw);
});
