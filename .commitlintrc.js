module.exports = {
  extends: ["@commitlint/config-conventional"],
  plugins: ["commitlint-plugin-function-rules"],
  rules: {
    // 默认 type-enum 不含 i18n，但仓库已有 31 处 `i18n:` 历史用法（翻译同步专属）
    "type-enum": [
      2,
      "always",
      [
        "build",
        "chore",
        "ci",
        "docs",
        "feat",
        "fix",
        "i18n",
        "perf",
        "refactor",
        "revert",
        "style",
        "test",
      ],
    ],
    "header-max-length": [0, "always", 200],
    "subject-case": [0],
    "scope-case": [0],
    "function-rules/scope-enum": [
      2, // level: error
      "always",
      (parsed) => {
        return [true];

        // if (parsed.subject && /\#\d/.test(parsed.subject)) {
        //   return [true];
        // }

        // return [false, `subject must contains issue number like '#1' `];
      },
    ],
  },
};
