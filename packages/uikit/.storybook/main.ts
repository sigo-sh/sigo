import { fileURLToPath } from "node:url";
import path from "path";

import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";

// Storybook 10 以原生 ESM 加载本文件，CJS 的 __dirname 不存在
const dirname = path.dirname(fileURLToPath(import.meta.url));

const config: StorybookConfig = {
  stories: ["../stories/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-docs"],
  framework: "@storybook/react-vite",
  viteFinal(config) {
    return mergeConfig(config, {
      resolve: {
        alias: {
          "@sigla/uikit": path.resolve(dirname, "../src"),
        },
      },
    });
  },
};

export default config;
