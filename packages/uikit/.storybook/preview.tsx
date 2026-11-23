import React, { useEffect } from "react";
import type { Preview } from "@storybook/react-vite";

import "./storybook.css";

// 设备视口配置
const deviceViewports: Record<string, { width: string }> = {
  desktop: { width: "100%" },
  tablet: { width: "768px" },
  mobile: { width: "375px" },
};

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Sigla Theme",
      toolbar: {
        title: "Theme",
        icon: "paintbrush",
        items: [
          { value: "dark", title: "Dark" },
          { value: "light", title: "Light" },
        ],
        dynamicTitle: true,
      },
    },
    device: {
      description: "Device Viewport",
      toolbar: {
        title: "Device",
        icon: "mobile",
        items: [
          { value: "desktop", title: "Desktop", icon: "browser" },
          { value: "tablet", title: "Tablet", icon: "tablet" },
          { value: "mobile", title: "Mobile", icon: "mobile" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "dark", device: "desktop" },
  decorators: [
    (Story, context) => {
      const theme = context.globals["theme"] || "dark";
      const device = context.globals["device"] || "desktop";
      const viewport = deviceViewports[device] ?? deviceViewports["desktop"]!;

      useEffect(() => {
        document.documentElement.dataset["theme"] = theme;
        document.documentElement.classList.toggle("dark", theme === "dark");
      }, [theme]);

      useEffect(() => {
        // 直接操作 iframe 宽度
        const iframe = window.frameElement as HTMLIFrameElement | null;
        if (iframe) {
          iframe.style.width = viewport.width;
          iframe.style.margin = viewport.width === "100%" ? "0" : "0 auto";
        }
      }, [viewport.width]);

      return (
        <div className="bg-background text-foreground p-6">
          <Story />
        </div>
      );
    },
  ],
};

export default preview;
