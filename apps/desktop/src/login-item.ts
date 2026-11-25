import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { app } from "electron";
import { z } from "zod";

// 「开机时在后台启动 Sigo」：桌面持有，Companion 不感知（ADR-0006）。
// 用户没碰过开关时随账号走（登录开、退出关）；用户改过一次后只认用户的选择，存在 userData/login-item.json。

/** 登录项启动时带的参数：Windows 与 Linux 靠它认出开机启动；macOS 另看 wasOpenedAtLogin。 */
export const HIDDEN_LAUNCH_FLAG = "--hidden";

const choiceSchema = z.object({ openAtLogin: z.boolean() });

export type LoginItemState = z.infer<typeof choiceSchema>;

/** 这次启动是不是系统登录时拉起的：是的话不开窗口，只让 Companion 在后台运行。 */
export function launchedAtLogin(argv: readonly string[]): boolean {
  if (argv.includes(HIDDEN_LAUNCH_FLAG)) return true;
  if (process.platform !== "darwin") return false;
  return app.getLoginItemSettings().wasOpenedAtLogin;
}

/** 未打包时由 Electron 可执行文件加 App 目录启动；打包后只有可执行文件。 */
function launchCommand(): string[] {
  return process.defaultApp && process.argv[1]
    ? [process.execPath, resolve(process.argv[1])]
    : [process.execPath];
}

// Linux 上 Electron 不提供登录项：按 XDG autostart 规范写一个 .desktop 文件。
function autostartFile() {
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(config, "autostart", "sigo.desktop");
}

/** Exec 键的参数：先按引号规则转义，再按字符串值规则转义反斜杠，`%` 写成 `%%`。 */
function desktopEntryArgument(value: string) {
  const quoted = `"${value.replaceAll(/["`$\\]/g, (character) => `\\${character}`)}"`;
  return quoted.replaceAll("\\", "\\\\").replaceAll("%", "%%");
}

/** Windows 读写登录项时要带同一组 path 与 args；macOS 忽略它们。 */
function windowsTarget() {
  const [path, ...args] = launchCommand();
  return { path: path ?? process.execPath, args: [...args, HIDDEN_LAUNCH_FLAG] };
}

function readSystem(): boolean {
  if (process.platform === "linux") return existsSync(autostartFile());
  return app.getLoginItemSettings(windowsTarget()).openAtLogin;
}

function writeSystem(openAtLogin: boolean) {
  if (process.platform !== "linux") {
    // macOS 由 wasOpenedAtLogin 认出开机启动；Windows 靠 args 里的 HIDDEN_LAUNCH_FLAG。
    app.setLoginItemSettings({ openAtLogin, ...windowsTarget() });
    return;
  }
  const file = autostartFile();
  if (!openAtLogin) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  const exec = [...launchCommand(), HIDDEN_LAUNCH_FLAG].map(desktopEntryArgument).join(" ");
  writeFileSync(
    file,
    `[Desktop Entry]\nType=Application\nName=Sigo\nExec=${exec}\nX-GNOME-Autostart-enabled=true\n`,
  );
}

export interface LoginItemOptions {
  /** 开关的值被自动改变时调用（随账号走），用于通知窗口刷新。 */
  onChange(): void;
}

export class LoginItem {
  readonly #options: LoginItemOptions;
  readonly #choiceFile: string;
  #choice: boolean | undefined;
  #signedIn: boolean | undefined;

  constructor(options: LoginItemOptions) {
    this.#options = options;
    this.#choiceFile = join(app.getPath("userData"), "login-item.json");
    this.#choice = this.#readChoice();
  }

  /** 开关当前的值：以系统登录项为准（用户也可能在系统设置里关掉）。 */
  state(): LoginItemState {
    return { openAtLogin: readSystem() };
  }

  /**
   * 用户拨动开关：写系统登录项并记下选择，之后不再随账号改变。值来自渲染进程，不是布尔值时抛稳定的错误，
   * 不把校验细节经 IPC 交给渲染进程。
   */
  set(value: unknown): LoginItemState {
    const parsed = choiceSchema.shape.openAtLogin.safeParse(value);
    if (!parsed.success) throw new Error("Invalid login item setting.");
    const openAtLogin = parsed.data;
    writeSystem(openAtLogin);
    this.#choice = openAtLogin;
    writeFileSync(this.#choiceFile, JSON.stringify({ openAtLogin }), { mode: 0o600 });
    return this.state();
  }

  /**
   * 账号状态变化：登录或退出登录时，用户没选过就跟着改。第一次调用只记下当前状态，
   * 启动时不改系统登录项（用户可能在系统设置里关过）。
   */
  followAccount(signedIn: boolean): void {
    const previous = this.#signedIn;
    this.#signedIn = signedIn;
    if (previous === undefined || previous === signedIn || this.#choice !== undefined) return;
    writeSystem(signedIn);
    this.#options.onChange();
  }

  #readChoice(): boolean | undefined {
    try {
      const parsed = choiceSchema.safeParse(JSON.parse(readFileSync(this.#choiceFile, "utf8")));
      return parsed.success ? parsed.data.openAtLogin : undefined;
    } catch {
      // 没改过开关或文件损坏：按没选过处理，随账号走。
      return;
    }
  }
}
