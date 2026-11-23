#!/usr/bin/env node
// pre-bash-multica-create.sh 的判定核心（ADR-0309 D6；docs/agents/issue-tracker.md「建票契约」）。
//
// 引号感知的 shell 词法：先按 bash 规则切词（单 / 双引号、反斜杠、注释、重定向、heredoc），
// 再按命令位找 `multica … issue create`，只看去引号后的独立 word 是否是 --status / 负责人 / --project。
// 引号里的「假 flag」（--title "x --status"）因此不算数。
// 嵌套命令串递归检查：`$( … )`、反引号、`<( … )`、`bash|sh|zsh -c '…'`、`eval …`、
// 管道或 heredoc 喂给不带脚本参数的 shell 的文本。前缀包装器（env / VAR=… / xargs / sudo / nohup …）先剥掉。
// 解析不了（引号 / 括号 / 反引号不闭合、嵌套过深）一律拦（fail closed）——宁可误拦，不许漏拦。
//
// 用法：stdin 喂 Claude Code PreToolUse JSON；退出码 2 = 拦，0 = 放行。也可 import { inspect }。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

class ParseError extends Error {}

const MAX_DEPTH = 12;
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const KEYWORDS = new Set([
  "!",
  "{",
  "}",
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "time",
]);
// 包装器：剥掉后面才是真正的命令。值 = 带值的短 / 长 flag（值不粘连时吃掉下一个 word）
const WRAPPERS = {
  env: new Set(["-u", "--unset", "-C", "--chdir"]),
  xargs: new Set([
    "-I",
    "-i",
    "-n",
    "-L",
    "-l",
    "-P",
    "-d",
    "-E",
    "-e",
    "-s",
    "-a",
    "--arg-file",
    "--delimiter",
    "--max-args",
    "--max-procs",
    "--replace",
  ]),
  sudo: new Set(["-u", "-g", "-C", "-h", "-p", "-U", "-r", "-t", "-D"]),
  doas: new Set(["-u", "-C"]),
  nohup: new Set(),
  command: new Set(),
  builtin: new Set(),
  exec: new Set(["-a"]),
  nice: new Set(["-n"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
  time: new Set(["-f", "-o"]),
};
const OPS = ["&&", "||", ";;", "|&", ";", "&", "|", "\n", "(", ")"];

// —— 词法 ——
// 返回 { tokens, end, nested }：tokens 为 {t:"word",v,raw} / {t:"op",v} / {t:"redir",v} / {t:"heredoc",body}；
// nested 为该段源码里所有命令替换的内部源码（递归检查用）。stopAtParen=true 时遇到未配对的 `)` 停下。
function lex(src, start = 0, stopAtParen = false) {
  const tokens = [];
  const nested = [];
  const pendingHeredocs = [];
  let i = start;
  let word = null; // {v, raw, quoted}
  let parenDepth = 0;

  const flush = () => {
    if (word) tokens.push({ t: "word", v: word.v, raw: word.raw, quoted: word.quoted });
    word = null;
  };
  const ensure = () => (word ??= { v: "", raw: "", quoted: false });
  const append = (v, raw) => {
    ensure();
    word.v += v;
    word.raw += raw;
  };

  // `$(` 起点在 i（指向 `(`）；返回闭合 `)` 之后的位置
  const readSubst = (open) => {
    const inner = lex(src, open + 1, true);
    if (src[inner.end] !== ")") throw new ParseError("$( … ) 不闭合");
    nested.push(src.slice(open + 1, inner.end));
    return inner.end + 1;
  };
  const readBacktick = (open) => {
    let j = open + 1;
    let body = "";
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\" && j + 1 < src.length) {
        body += src[j + 1];
        j += 2;
        continue;
      }
      body += src[j];
      j += 1;
    }
    if (j >= src.length) throw new ParseError("反引号不闭合");
    nested.push(body);
    return j + 1;
  };
  const readBraceVar = (open) => {
    // `${ … }`：按字面吃到配对的 `}`
    let depth = 0;
    for (let j = open; j < src.length; j += 1) {
      if (src[j] === "{") depth += 1;
      else if (src[j] === "}") {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
    }
    throw new ParseError("${ … } 不闭合");
  };

  // 展开型 heredoc 正文：只认 $( ) 与反引号（引号在正文里是字面字符）
  const substitutionsIn = (text) => {
    for (let j = 0; j < text.length; j += 1) {
      if (text[j] === "\\") {
        j += 1;
        continue;
      }
      if (text[j] === "$" && text[j + 1] === "(") {
        const inner = lex(text, j + 2, true);
        if (text[inner.end] !== ")") throw new ParseError("heredoc 里的 $( … ) 不闭合");
        nested.push(text.slice(j + 2, inner.end));
        j = inner.end;
        continue;
      }
      if (text[j] === "`") {
        const close = text.indexOf("`", j + 1);
        if (close === -1) throw new ParseError("heredoc 里的反引号不闭合");
        nested.push(text.slice(j + 1, close));
        j = close;
      }
    }
  };

  const consumeHeredocs = () => {
    // i 指向换行之后：依次读各 heredoc 正文
    for (const h of pendingHeredocs) {
      const lines = [];
      for (;;) {
        if (i >= src.length) throw new ParseError(`heredoc ${h.delim} 不闭合`);
        let nl = src.indexOf("\n", i);
        if (nl === -1) nl = src.length;
        const line = src.slice(i, nl);
        i = nl + 1;
        const cmp = h.strip ? line.replace(/^\t+/, "") : line;
        if (cmp === h.delim) break;
        lines.push(line);
      }
      h.token.body = lines.join("\n");
      if (h.expands) substitutionsIn(h.token.body);
    }
    pendingHeredocs.length = 0;
  };

  while (i < src.length) {
    const c = src[i];

    if (c === "\\") {
      if (src[i + 1] === "\n") {
        i += 2; // 续行
        continue;
      }
      if (i + 1 >= src.length) throw new ParseError("末尾孤立反斜杠");
      append(src[i + 1], src.slice(i, i + 2));
      word.quoted = true;
      i += 2;
      continue;
    }
    if (c === "'") {
      const close = src.indexOf("'", i + 1);
      if (close === -1) throw new ParseError("单引号不闭合");
      append(src.slice(i + 1, close), src.slice(i, close + 1));
      word.quoted = true;
      i = close + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let v = "";
      for (;;) {
        if (j >= src.length) throw new ParseError("双引号不闭合");
        const d = src[j];
        if (d === '"') break;
        if (d === "\\" && j + 1 < src.length && '$`"\\\n'.includes(src[j + 1])) {
          if (src[j + 1] !== "\n") v += src[j + 1];
          j += 2;
          continue;
        }
        if (d === "$" && src[j + 1] === "(") {
          const after = readSubst(j + 1);
          v += src.slice(j, after);
          j = after;
          continue;
        }
        if (d === "$" && src[j + 1] === "{") {
          const after = readBraceVar(j + 1);
          v += src.slice(j, after);
          j = after;
          continue;
        }
        if (d === "`") {
          const after = readBacktick(j);
          v += src.slice(j, after);
          j = after;
          continue;
        }
        v += d;
        j += 1;
      }
      append(v, src.slice(i, j + 1));
      word.quoted = true;
      i = j + 1;
      continue;
    }
    if (c === "$" && src[i + 1] === "(") {
      const after = readSubst(i + 1);
      append(src.slice(i, after), src.slice(i, after));
      i = after;
      continue;
    }
    if (c === "$" && src[i + 1] === "{") {
      const after = readBraceVar(i + 1);
      append(src.slice(i, after), src.slice(i, after));
      i = after;
      continue;
    }
    if (c === "`") {
      const after = readBacktick(i);
      append(src.slice(i, after), src.slice(i, after));
      i = after;
      continue;
    }
    if ((c === "<" || c === ">") && src[i + 1] === "(") {
      // 进程替换 <( … ) / >( … )
      const after = readSubst(i + 1);
      append(src.slice(i, after), src.slice(i, after));
      i = after;
      continue;
    }
    if (c === "#" && !word) {
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }
    if (c === " " || c === "\t") {
      flush();
      i += 1;
      continue;
    }
    if (c === "<" || c === ">" || (c === "&" && src[i + 1] === ">")) {
      // 重定向：紧贴在前的纯数字 word 是 fd，丢掉
      if (word && !word.quoted && /^\d+$/.test(word.v)) word = null;
      flush();
      let op = c;
      let j = i + 1;
      while (j < src.length && "<>&|-".includes(src[j]) && op.length < 3) {
        op += src[j];
        j += 1;
      }
      i = j;
      if (op === "<<" || op === "<<-") {
        // heredoc：读定界符（可带引号），正文在下一个换行之后
        while (src[i] === " " || src[i] === "\t") i += 1;
        const delimRaw = src.slice(i).split(/[\s;&|<>()]/, 1)[0];
        i += delimRaw.length;
        const delim = lex(delimRaw).tokens[0]?.v ?? "";
        if (!delim) throw new ParseError("heredoc 缺定界符");
        const token = { t: "heredoc", body: "" };
        tokens.push(token);
        // 定界符不带引号时正文里的 $( ) / 反引号照样会执行，要递归检查
        pendingHeredocs.push({
          delim,
          strip: op === "<<-",
          token,
          expands: !/['"\\]/.test(delimRaw),
        });
        continue;
      }
      if (op === "<<<") {
        // here-string：下一个 word 是喂给命令 stdin 的文本
        tokens.push({ t: "herestring" });
        continue;
      }
      tokens.push({ t: "redir", v: op });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      flush();
      if (op === "(") parenDepth += 1;
      if (op === ")") {
        if (parenDepth === 0) {
          if (stopAtParen) return { tokens, end: i, nested };
          throw new ParseError("多余的 )");
        }
        parenDepth -= 1;
      }
      tokens.push({ t: "op", v: op });
      i += op.length;
      if (op === "\n" && pendingHeredocs.length > 0) consumeHeredocs();
      continue;
    }
    append(c, c);
    i += 1;
  }
  flush();
  if (pendingHeredocs.length > 0) throw new ParseError("heredoc 不闭合");
  if (stopAtParen) throw new ParseError("$( … ) 不闭合");
  if (parenDepth !== 0) throw new ParseError("( 不闭合");
  return { tokens, end: i, nested };
}

// —— 切命令 ——
// 返回 pipelines：每条 pipeline 是若干 simple command，每个 command = { words, heredocs }
function toPipelines(tokens) {
  const pipelines = [];
  let pipeline = [];
  let cmd = { words: [], heredocs: [] };
  let skipNext = false;
  let hereString = false;
  const endCmd = () => {
    if (cmd.words.length > 0 || cmd.heredocs.length > 0) pipeline.push(cmd);
    cmd = { words: [], heredocs: [] };
  };
  const endPipeline = () => {
    endCmd();
    if (pipeline.length > 0) pipelines.push(pipeline);
    pipeline = [];
  };
  for (const tok of tokens) {
    if (tok.t === "redir") {
      skipNext = true;
      continue;
    }
    if (tok.t === "heredoc") {
      cmd.heredocs.push(tok.body);
      continue;
    }
    if (tok.t === "herestring") {
      hereString = true;
      continue;
    }
    if (tok.t === "word") {
      if (hereString) cmd.heredocs.push(tok.v);
      else if (!skipNext) cmd.words.push(tok.v);
      skipNext = false;
      hereString = false;
      continue;
    }
    skipNext = false;
    hereString = false;
    if (tok.v === "|" || tok.v === "|&") endCmd();
    else endPipeline();
  }
  endPipeline();
  return pipelines;
}

const basename = (w) => w.slice(w.lastIndexOf("/") + 1);
const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(w);

// 剥掉关键字、变量赋值前缀与包装器，返回真正的命令 words
function unwrap(words) {
  let ws = words;
  for (;;) {
    while (ws.length > 0 && (KEYWORDS.has(ws[0]) || isAssignment(ws[0]))) ws = ws.slice(1);
    if (ws.length === 0) return ws;
    const name = basename(ws[0]);
    const valued = WRAPPERS[name];
    if (!valued) return ws;
    let j = 1;
    while (j < ws.length) {
      const w = ws[j];
      if (w === "--") {
        j += 1;
        break;
      }
      if (name === "env" && isAssignment(w)) {
        j += 1;
        continue;
      }
      if (!w.startsWith("-") || w === "-") break;
      if (name === "env" && (w === "-S" || w === "--split-string")) {
        // env -S "cmd args"：把字符串拆开当命令
        return unwrap([...(ws[j + 1] ?? "").split(/\s+/).filter(Boolean), ...ws.slice(j + 2)]);
      }
      j += valued.has(w) ? 2 : 1;
    }
    ws = ws.slice(j);
    if (name === "timeout" && ws.length > 0) ws = ws.slice(1); // 时长参数
  }
}

// shell 调用：返回 { script: -c 的命令串 | null, readsStdin }
function shellInvocation(args) {
  let hasC = false;
  let j = 0;
  while (j < args.length) {
    const w = args[j];
    if (w === "--") {
      j += 1;
      break;
    }
    if (!(w.startsWith("-") || w.startsWith("+")) || w === "-" || w === "+") break;
    if (
      (w === "-o" ||
        w === "+o" ||
        w === "-O" ||
        w === "+O" ||
        w === "--rcfile" ||
        w === "--init-file") &&
      j + 1 < args.length
    ) {
      j += 2;
      continue;
    }
    if (/^-[a-zA-Z]+$/.test(w) && w.includes("c")) hasC = true;
    j += 1;
  }
  if (hasC) {
    if (j >= args.length) throw new ParseError("-c 缺命令串");
    return { script: args[j], readsStdin: false };
  }
  const readsStdin =
    j >= args.length || args[j] === "-" || args.slice(0, j).some((w) => /^-[a-zA-Z]*s/.test(w));
  return { script: null, readsStdin };
}

function checkCreate(args) {
  // 只看帮助（`--help`）不建票。不认 `-h`：标题里的 " -h " 会被误当帮助而漏拦。
  if (args.includes("--help")) return null;
  const has = (re) => args.some((w) => re.test(w));
  const missing = [];
  if (!has(/^--status(=|$)/)) missing.push("--status");
  if (!has(/^--assignee(-id)?(=|$)|^--assignee-picker$/))
    missing.push("负责人(--assignee/--assignee-id/--assignee-picker)");
  if (!has(/^--project(=|$)/)) missing.push("--project");
  return missing;
}

// multica 之后：跳过全局 flag（含短 flag 与其值），命中 `issue create` 即建票
function multicaCreateArgs(args) {
  let prevFlagTakesValue = false;
  for (let j = 0; j < args.length; j += 1) {
    const w = args[j];
    if (w === "issue" && args[j + 1] === "create") return args.slice(j + 2);
    if (w.startsWith("-")) {
      prevFlagTakesValue = !w.includes("=");
      continue;
    }
    if (prevFlagTakesValue) {
      prevFlagTakesValue = false;
      continue;
    }
    return null;
  }
  return null;
}

export function inspect(command) {
  const found = [];
  const walk = (src, depth) => {
    if (depth > MAX_DEPTH) throw new ParseError("嵌套过深");
    const { tokens, nested } = lex(src);
    for (const inner of nested) walk(inner, depth + 1);
    for (const pipeline of toPipelines(tokens)) {
      pipeline.forEach((cmd, idx) => {
        const words = unwrap(cmd.words);
        if (words.length === 0) return;
        const name = basename(words[0]);
        const args = words.slice(1);
        if (name === "multica") {
          const createArgs = multicaCreateArgs(args);
          if (createArgs) {
            const missing = checkCreate(createArgs);
            if (missing) found.push({ text: words.join(" "), missing });
          }
          return;
        }
        if (name === "eval") {
          walk(args.join(" "), depth + 1);
          return;
        }
        if (SHELLS.has(name)) {
          const { script, readsStdin } = shellInvocation(args);
          if (script !== null) walk(script, depth + 1);
          if (readsStdin) {
            // 喂进这个 shell 的文本：本命令的 heredoc + 管道上游各命令的参数与 heredoc
            for (const body of cmd.heredocs) walk(body, depth + 1);
            for (const up of pipeline.slice(0, idx)) {
              for (const body of up.heredocs) walk(body, depth + 1);
              const text = unwrap(up.words).slice(1).join(" ");
              if (/multica/.test(text)) walk(text, depth + 1);
            }
          }
        }
      });
    }
  };
  try {
    walk(command, 0);
  } catch (error) {
    if (error instanceof ParseError) return { error: error.message, found };
    throw error;
  }
  return { error: null, found };
}

function main() {
  let command = "";
  try {
    command = JSON.parse(readFileSync(0, "utf8"))?.tool_input?.command ?? "";
  } catch {
    process.exit(0);
  }
  if (!command) process.exit(0);
  const { error, found } = inspect(command);
  const bad = found.filter((f) => f.missing.length > 0);
  const total = found.length;
  if (!error && bad.length === 0) process.exit(0);
  const out = [];
  if (error) {
    out.push(`🔒 命令里出现 multica，但无法可靠解析（${error}），按 fail closed 拦下。`);
    out.push(
      "修法：把标题 / 正文挪进 --description-file，命令本身保持引号配对、不嵌套多层 shell。",
    );
  } else {
    out.push(
      `🔒 Multica 建票必须显式带状态、负责人、项目：检测到 ${total} 处 \`multica issue create\`，${bad.length} 处不全。`,
    );
    found.forEach((f, idx) => {
      if (f.missing.length > 0) out.push(`  - 第 ${idx + 1} 处缺：${f.missing.join(" ")}`);
    });
  }
  out.push(
    "修法：每处都带 `--status <key> --assignee <名字>（或 --assignee-id <uuid> / --assignee-picker） --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e`；",
    "      不传 --status 会落进 todo，负责人是 agent 就立刻开跑。入口状态与负责人按 docs/agents/issue-tracker.md「建票契约」选。",
    "注意：整条 Bash 都没执行，同一条命令里前面的步骤（如 heredoc 写正文文件）也没跑，改完要整条重跑。",
  );
  process.stderr.write(`${out.join("\n")}\n`);
  process.exit(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
