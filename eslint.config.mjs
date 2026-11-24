import eslint from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

import { boundaryRule } from "./tooling/boundaries.mjs";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.turbo/**",
      "**/.scratch/**",
      "**/test-results/**",
      "**/playwright-report/**",
      // 过渡期 pnpm hook，HERD-57 删除。
      ".pnpmfile.cjs",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    plugins: { herdbeat: { rules: { boundaries: boundaryRule } } },
    rules: { "herdbeat/boundaries": "error" },
  },
  {
    files: ["apps/{web,mobile}/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ["tooling/**/*.{js,mjs,cjs}", "apps/*/scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
      },
    },
  },
  {
    files: ["apps/mobile/*.config.js", "apps/mobile/src/**/*.generated.js"],
    languageOptions: {
      globals: {
        module: "readonly",
        require: "readonly",
        __dirname: "readonly",
      },
    },
  },
);
