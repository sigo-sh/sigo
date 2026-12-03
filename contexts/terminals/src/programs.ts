import { z } from "zod";

// 终端里跑的是什么程序：与 herdr-app `src/programs.rs` 的 `resolve` 同一套规则（SIGO 标签名对齐 herdr-app）。
// 先看 agent 自己上报的 `app`，再看终端正在跑的 argv；都按程序表（内置表叠加用户的 programs.json）认。

// serde 的 Option 把 null 当没写：这里同样接受 null，再当作缺省。
const entrySchema = z
  .object({
    name: z.string().nullish(),
    match: z.array(z.string()).nullish(),
  })
  .transform(({ name, match }) => ({
    ...(name != null && { name }),
    ...(match != null && { match }),
  }));

type ProgramEntry = { name?: string; match?: string[] };

/** 程序表（herdr-app `programs.json` 的形状）；用户写的表可能缺字段或写 null。 */
export interface ProgramTable {
  shells?: string[] | null | undefined;
  interpreters?: string[] | null | undefined;
  programs?:
    | Record<string, { name?: string | null | undefined; match?: string[] | null | undefined }>
    | null
    | undefined;
}

interface ParsedProgramTable {
  shells: string[];
  interpreters: string[];
  programs: Record<string, ProgramEntry>;
}

/** 程序表里认程序要用的字段，未知字段丢弃。 */
export const programTableSchema: z.ZodType<ParsedProgramTable, ProgramTable> = z.object({
  shells: z
    .array(z.string())
    .nullish()
    .transform((list) => list ?? []),
  interpreters: z
    .array(z.string())
    .nullish()
    .transform((list) => list ?? []),
  programs: z
    .record(z.string(), entrySchema)
    .nullish()
    .transform((programs) => programs ?? {}),
});

const PROGRAM_TEXT_MAX = 256;

/** 一个终端在界面上的程序：表里的 key、显示名，以及是否由 agent 上报。 */
export const terminalProgramSchema: z.ZodObject<{
  key: z.ZodString;
  name: z.ZodString;
  agent: z.ZodBoolean;
}> = z.object({
  key: z.string().max(PROGRAM_TEXT_MAX),
  name: z.string().max(PROGRAM_TEXT_MAX),
  agent: z.boolean(),
});

export type TerminalProgram = z.infer<typeof terminalProgramSchema>;

/**
 * 用户的表叠在内置表上：shell 和解释器追加，程序逐项覆盖（同 herdr-app `programs::load`）。
 * 用户表不合法时只用内置表。
 */
export function mergeProgramTables(builtIn: ProgramTable, userTable: unknown): ProgramTable {
  const base = programTableSchema.parse(builtIn);
  const parsed = programTableSchema.safeParse(userTable);
  if (!parsed.success) return base;
  const programs: Record<string, ProgramEntry> = { ...base.programs };
  for (const [key, entry] of Object.entries(parsed.data.programs)) {
    const current = programs[key] ?? {};
    const name = entry.name ?? current.name;
    const match = entry.match?.length ? entry.match : current.match;
    programs[key] = { ...(name !== undefined && { name }), ...(match && { match }) };
  }
  return {
    shells: [...base.shells, ...parsed.data.shells],
    interpreters: [...base.interpreters, ...parsed.data.interpreters],
    programs,
  };
}

/** 可执行文件名：去目录、去开头的 `-`（login shell），去 Windows 的 `.exe`。 */
function executableName(word: string): string {
  const last = word.split(/[/\\]/).pop() ?? word;
  const name = last.replace(/^-+/, "");
  return name.toLowerCase().endsWith(".exe") ? name.slice(0, -4) : name;
}

const PS_QUOTES = new Set(["'", "‘", "’", "‚", "‛"]);

/** `& 'prog' 'arg 1'`（PowerShell `-Command`）拆回单词；不是这种形状时为 undefined。 */
function powershellWords(line: string): string[] | undefined {
  if (!line.startsWith("& ")) return undefined;
  const chars = Array.from(line.slice(2));
  const words: string[] = [];
  let index = 0;
  while (index < chars.length) {
    const char = chars[index++] ?? "";
    if (char === " ") continue;
    if (!PS_QUOTES.has(char)) return undefined;
    let word = "";
    while (index < chars.length) {
      const next = chars[index++] ?? "";
      if (PS_QUOTES.has(next)) {
        const following = chars[index];
        if (following !== undefined && PS_QUOTES.has(following)) {
          word += following;
          index++;
          continue;
        }
        break;
      }
      word += next;
    }
    words.push(word);
  }
  return words;
}

interface CompiledTable {
  shells: string[];
  interpreters: string[];
  /** 按 key 排序，与 herdr-app 的 BTreeMap 遍历顺序一致。 */
  programs: [string, ProgramEntry][];
}

function findEntry(table: CompiledTable, name: string): [string, ProgramEntry] | undefined {
  const lower = name.toLowerCase();
  const byKey = table.programs.find(([key]) => key === name || key.toLowerCase() === lower);
  const byMatch = table.programs.find(([, entry]) =>
    (entry.match ?? []).some((alias) => alias === name || alias.toLowerCase() === lower),
  );
  // 显式 key 优先，只有通用的 `agent` 让给别名（Cursor 的 CLI 进程就叫 `agent`）。
  if (byKey && byMatch && byKey[0] === "agent") return byMatch;
  return byKey ?? byMatch;
}

function programShown(
  key: string,
  entry: ProgramEntry | undefined,
  agent: boolean,
  name?: string,
): TerminalProgram {
  // agent 上报的 app 和命令名都是外部输入：截到线上字段允许的长度，免得一个终端让整份目录解析失败。
  const shownName = name ?? entry?.name ?? key;
  return { key: key.slice(0, PROGRAM_TEXT_MAX), name: shownName.slice(0, PROGRAM_TEXT_MAX), agent };
}

function namedEntry(table: CompiledTable, key: string): ProgramEntry | undefined {
  return table.programs.find(([name]) => name === key)?.[1];
}

const SHELL_WRAPPERS = new Set([
  "command $argv[2..]; exec $argv[1] -i",
  "command $argv[2..]; exec $argv[1] -li",
]);
const SCRIPT_SUFFIXES = [".js", ".mjs", ".cjs", ".ts", ".py", ".rb"];

function resolve(
  table: CompiledTable,
  app: string | undefined,
  argv: readonly string[],
): TerminalProgram {
  if (app) {
    const found = findEntry(table, app);
    return found
      ? programShown(found[0], found[1], true)
      : programShown("agent", namedEntry(table, "agent"), true, app);
  }
  const isShell = (word: string) => table.shells.includes(executableName(word));
  const [first = "", flag = "", script = "", command = ""] = argv;
  // herdr-app 在用户的 shell 里起命令：`zsh -ic '"$@"; exec "$0" -i' zsh <cmd>...`，或 fish 的写法。
  if (
    argv.length > 4 &&
    isShell(first) &&
    flag.startsWith("-") &&
    flag.endsWith("c") &&
    (script.includes('"$@"') || SHELL_WRAPPERS.has(script))
  )
    return resolve(table, undefined, argv.slice(4));
  // Windows：`pwsh -NoExit -Command "& 'codex' ..."`。
  if (argv.length === 4 && isShell(first) && flag === "-NoExit" && script === "-Command") {
    const words = powershellWords(command);
    if (words) return resolve(table, undefined, words);
  }
  if (argv.length === 0) return programShown("shell", namedEntry(table, "shell"), false);
  const program = executableName(first);
  // `node .../vite.js dev`、`npx vite`、`uv run pytest`：认得出就显示它们跑的程序。
  if (table.interpreters.includes(program)) {
    for (const arg of argv.slice(1)) {
      if (arg.startsWith("-")) continue;
      const name = executableName(arg);
      const suffix = SCRIPT_SUFFIXES.find((ending) => name.endsWith(ending));
      const stem = suffix ? name.slice(0, -suffix.length) : name;
      const found = findEntry(table, stem);
      if (found && !table.interpreters.includes(found[0]))
        return programShown(found[0], found[1], false);
    }
  }
  const found = findEntry(table, program);
  if (found) return programShown(found[0], found[1], false);
  if (table.shells.includes(program))
    return programShown("shell", namedEntry(table, "shell"), false, program);
  return programShown("program", namedEntry(table, "program"), false, program);
}

/** 一个终端在界面上的程序：给 agent 上报的 `app`（没有为 null）和正在跑的 argv。 */
export type ProgramResolver = (
  app: string | null | undefined,
  argv: readonly string[],
) => TerminalProgram;

/**
 * 按程序表认终端的程序：agent 上报了 `app` 就按它认，否则按正在跑的 argv（调用方传前台进程的 argv，
 * 没有再退回启动命令）。表只解析一次，返回的函数可反复调用。
 */
export function programResolver(table: ProgramTable): ProgramResolver {
  const parsed = programTableSchema.parse(table);
  const compiled: CompiledTable = {
    shells: parsed.shells,
    interpreters: parsed.interpreters,
    programs: Object.entries(parsed.programs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  };
  return (app, argv) => resolve(compiled, app || undefined, argv);
}
