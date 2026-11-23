#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function gitGrep(pattern, pathspecs) {
  const result = spawnSync(
    "git",
    ["grep", "--untracked", "-nI", "-i", "-E", pattern, "--", ...pathspecs],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (result.status === 0) return result.stdout.trim().split("\n").filter(Boolean);
  if (result.status === 1) return [];
  throw new Error(result.stderr || `git grep 失败（exit ${result.status}）`);
}

function excludeExplicitlySupersededLines(matches) {
  return matches.filter((match) => {
    const lineNumberSeparator = match.indexOf(":", match.indexOf(":") + 1);
    const line = match.slice(lineNumberSeparator + 1);
    return !/\bsuperseded\b/i.test(line);
  });
}

const issueWritePattern = [
  "(^|[,{[:space:]])['\"]?issues['\"]?[[:space:]]*:[[:space:]]*['\"]?write['\"]?",
  "([,}#[:space:]]|$)",
].join("");
const cliCreatePattern = [
  "(^|[^[:alnum:]_])gh[[:space:]]+issue[[:space:]]+",
  "create",
  "([^[:alnum:]_]|$)",
].join("");
const createIssueActionPattern = [
  "^[[:space:]]*(-[[:space:]]*)?['\"]?uses['\"]?[[:space:]]*:[[:space:]]*['\"]?peter-evans/",
  "create-issue-from-file",
  "(@[^[:space:]#'\"]+)?['\"]?([[:space:]]*#.*)?$",
].join("");
const englishSkillInstructionPattern = [
  "(^|[^[:alnum:]_])(open|create|file)[[:space:]]+(a|an)?[[:space:]]*github",
  "[[:space:]]+issues?([^[:alnum:]_]|$)",
].join("");
const chineseSkillInstructionPattern = "(开|创建|新建)[^[:cntrl:]]{0,20}github[[:space:]]+issues?";
const rootSkillPaths = [".agents/skills", ".claude/skills"];

const violations = [
  ...gitGrep(issueWritePattern, [".github"]),
  ...gitGrep(cliCreatePattern, [".github"]),
  ...gitGrep(createIssueActionPattern, [".github"]),
  ...excludeExplicitlySupersededLines(gitGrep(cliCreatePattern, rootSkillPaths)),
  ...excludeExplicitlySupersededLines(gitGrep(englishSkillInstructionPattern, rootSkillPaths)),
  ...excludeExplicitlySupersededLines(gitGrep(chineseSkillInstructionPattern, rootSkillPaths)),
];

if (violations.length > 0) {
  process.stderr.write(
    `❌ tracker 收口护栏命中：\n${violations.map((item) => `- ${item}`).join("\n")}\n\n` +
      "GitHub issues 已冻结只读：删除开票权限/动作；需要新票请在 Linear team Sigla 创建。\n",
  );
  process.exit(1);
}

process.stdout.write("✅ tracker 收口护栏通过：未发现 GitHub 开票入口。\n");
