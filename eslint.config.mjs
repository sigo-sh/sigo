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
);
