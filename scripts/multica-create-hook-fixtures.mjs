#!/usr/bin/env node
// 红绿环：.claude/hooks/pre-bash-multica-create.sh（ADR-0309 D6）。
// 喂 Claude Code PreToolUse 的 stdin JSON，断言退出码：2 = 拦（红），0 = 放行（绿）。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = path.join(ROOT, ".claude/hooks/pre-bash-multica-create.sh");

const PROJECT = "9c6385d7-43e7-4e30-bf18-8f1708d3c97e";
const FULL = `--status backlog --assignee forsigner --project ${PROJECT}`;

function runHook(command) {
  return spawnSync("bash", [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
  });
}

let failed = 0;
function expect(command, expectedStatus, label) {
  const result = runHook(command);
  if (result.status === expectedStatus) {
    process.stdout.write(`✓ ${label}\n`);
    return;
  }
  failed += 1;
  process.stdout.write(
    `✗ ${label}：期望退出码 ${expectedStatus}，实得 ${result.status}\n${result.stderr ?? ""}\n`,
  );
}
const red = (command, label) => expect(command, 2, label);
const green = (command, label) => expect(command, 0, label);

// —— 红：三项缺任一 ——
red(`multica issue create --title t --assignee forsigner --project ${PROJECT}`, "缺 --status 必红");
red(`multica issue create --title t --status backlog --project ${PROJECT}`, "缺负责人必红");
red(`multica issue create --title t --status backlog --assignee forsigner`, "缺 --project 必红");
red("multica issue create --title t", "三项全缺必红");
red("multica issue create --title 'a -h b'", "标题里的 -h 不当帮助、仍红");

// —— 红：同命令多张票逐张计数 ——
red(
  `multica issue create --title a ${FULL} && multica issue create --title b --status backlog`,
  "两张票只一张齐全必红",
);
red(
  `multica issue create --title a --status backlog --status todo --assignee x --project ${PROJECT}; multica issue create --title b --assignee y --project ${PROJECT}`,
  "flag 总数够但第二张缺 --status 必红",
);
red(
  `cd /repo && multica issue create --title a --status backlog --project ${PROJECT}`,
  "&& 之后的建票缺负责人必红",
);
red(
  `/opt/homebrew/bin/multica --profile dev issue create --title t --status backlog --project ${PROJECT}`,
  "带路径 + 全局 flag 调用缺负责人必红",
);
red(
  `multica issue create --title t \\\n  --status backlog \\\n  --assignee forsigner`,
  "续行多行写法缺 --project 必红",
);
red(
  `ID=$(multica issue create --title t --status backlog --assignee x --output json)`,
  "$() 里建票缺 --project 必红",
);

// —— 红：包装器 / 嵌套命令串 / 引号里的假 flag（ADR-0309 D6：只许误拦、不许漏拦）——
red(
  `env X=1 multica issue create --title t --status backlog --project ${PROJECT}`,
  "env 前缀缺负责人必红",
);
red(
  `FOO=1 multica issue create --title t --status backlog --project ${PROJECT}`,
  "变量赋值前缀缺负责人必红",
);
red(
  `bash -c "multica issue create --title t --status backlog --project ${PROJECT}"`,
  "bash -c 里缺负责人必红",
);
red(
  `sh -c 'multica issue create --title t --assignee x --project ${PROJECT}'`,
  "sh -c 里缺 --status 必红",
);
red(
  `bash -lc "cd /repo && multica issue create --title t --assignee x --project ${PROJECT}"`,
  "bash -lc 组合短 flag 里缺 --status 必红",
);
red(
  `eval "multica issue create --title t --status backlog --assignee x"`,
  "eval 里缺 --project 必红",
);
red(
  `eval multica issue create --title t --status backlog --assignee x`,
  "eval 未加引号缺 --project 必红",
);
red(
  "echo `multica issue create --title t --status backlog --assignee x`",
  "反引号里缺 --project 必红",
);
red(
  `echo "$(multica issue create --title t --status backlog --assignee x)"`,
  "双引号里的 $() 缺 --project 必红",
);
red(`echo $(echo $(multica issue create --title t))`, "多层 $() 嵌套缺项必红");
red(
  `printf 'a\\n' | xargs -I{} multica issue create --title {} --status backlog --project ${PROJECT}`,
  "xargs 之后缺负责人必红",
);
red(
  `xargs -n 1 sh -c 'multica issue create --title "$0" --status backlog'`,
  "xargs sh -c 嵌套缺项必红",
);
red(
  `multica -p dev issue create --title t --status backlog --project ${PROJECT}`,
  "短全局 flag 之后缺负责人必红",
);
red(
  `multica issue create --title "x --status --project --assignee y"`,
  "引号值里的假 flag 不算数、必红",
);
red(
  `multica issue create --title 'x --status=a --project=b --assignee-id=c'`,
  "单引号值里的 = 假 flag 不算数、必红",
);
red(`multica issue create --title "unterminated ${FULL}`, "引号不闭合无法解析、fail closed 必红");
red(`echo $(multica issue create ${FULL}`, "$() 不闭合无法解析、fail closed 必红");
red(
  `echo "multica issue create --title t --status backlog" | bash`,
  "管道喂给 bash 的建票串缺项必红",
);
red(
  `bash <<'EOF'\nmultica issue create --title t --status backlog\nEOF`,
  "喂给 bash 的 heredoc 里缺项必红",
);
red(
  `sudo -u me nohup multica issue create --title t --status backlog --project ${PROJECT}`,
  "sudo/nohup 包装缺负责人必红",
);
red(
  `"multica" issue create --title t --status backlog --project ${PROJECT}`,
  "引号包住命令名缺负责人必红",
);
red(
  `multica issue cre""ate --title t --status backlog --project ${PROJECT}`,
  "子命令被引号拼接仍识别、缺负责人必红",
);
red(
  `cat <<EOF\\n$(multica issue create --title t --status backlog)\\nEOF`,
  "不带引号定界符的 heredoc 里的 $() 缺项必红",
);
red(`bash <<< "multica issue create --title t --status backlog"`, "here-string 喂给 bash 缺项必红");

// —— 绿：三项齐全 ——
green(`multica issue create --title t ${FULL}`, "三项齐全放行");
green(
  `multica issue create --title t --status=backlog --assignee-id=bea9efe1-37d6-4f43-8e30-67f14ca3616e --project=${PROJECT}`,
  "= 写法 + --assignee-id 放行",
);
green(
  `multica issue create --title a ${FULL} && multica issue create --title b --stage 1 --parent SIG-6 ${FULL}`,
  "两张票都齐全放行",
);
green(
  `multica issue create --title t \\\n  --status backlog \\\n  --assignee forsigner \\\n  --project ${PROJECT} \\\n  --description-file body.md`,
  "续行多行写法齐全放行",
);
green(`multica --profile dev issue create --title t ${FULL}`, "全局 flag 之后齐全放行");

green(
  `multica issue create --title t --assignee-picker --status backlog --project ${PROJECT}`,
  "--assignee-picker 放行",
);
green(`env X=1 multica issue create --title t ${FULL}`, "env 前缀齐全放行");
green(`bash -c "multica issue create --title t ${FULL}"`, "bash -c 里齐全放行");
green(
  `multica -p dev issue create --title "a; b | c" ${FULL}`,
  "短全局 flag + 引号里的分隔符齐全放行",
);
green(
  `ID=$(multica issue create --title t ${FULL} --output json) && echo "$ID" 2>&1`,
  "$() 里齐全放行",
);
green(
  `cat > /tmp/body.md <<'EOF'\nmultica issue create --title don't\nEOF\nmultica issue create --title t ${FULL} --description-file /tmp/body.md`,
  "写正文的 heredoc 不当命令、齐全放行",
);

// —— 绿：不是建票调用 ——
green('grep -rn "multica issue create" docs/', "grep 搜索不误拦");
green("rg 'multica issue create' .claude", "rg 搜索不误拦");
green("echo multica issue create", "echo 参数不误拦");
green("multica issue create --help", "--help 放行");
green("multica issue get SIG-7 --output json", "读票放行");
green("multica issue status SIG-7 done", "改状态放行");
green("git commit -m 'docs: multica issue create 契约'", "commit message 不误拦");
green("# multica issue create --title t\nls", "注释不误拦");
green(`grep -n "multica issue create" docs/a.md | head -3`, "管道里的搜索不误拦");

if (failed > 0) {
  process.stdout.write(`\n${failed} 条用例失败\n`);
  process.exit(1);
}
