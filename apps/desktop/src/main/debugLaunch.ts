/**
 * 打包版启动自检的判据（ADR-0265 §4，ADR-0273 §5）：同用户进程能带调试开关重启 Sigla.app，拿到 main 或
 * 渲染层的身份（SIGLA-2215）。`--remote-debugging-*` 没有 fuse 管；`--inspect*` / `NODE_OPTIONS` /
 * `ELECTRON_RUN_AS_NODE` 已被 fuse 废掉，但出现本身就是攻击迹象，一并拒。
 *
 * 返回命中的参数（环境变量记作 `env:<NAME>`），空数组 = 放行。只在 `app.isPackaged` 时调用。
 */
export function findDebugLaunchSwitches({
  argv,
  env,
  platform,
}: {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
}): string[] {
  // Chromium 的开关前缀：POSIX 认 `--` / `-`，Windows 另认 `/`；Windows 上开关名大小写不敏感，这里一律按不敏感判，宁严勿漏。
  const prefix = platform === "win32" ? /^(?:--|-|\/)/ : /^(?:--|-)/;
  const hits = argv.slice(1).filter((arg) => {
    const match = prefix.exec(arg);
    if (!match) return false;
    const name = arg.slice(match[0].length).split("=", 1)[0]?.toLowerCase() ?? "";
    return /^remote-debugging-/.test(name) || /^inspect(?:$|-)/.test(name);
  });
  for (const name of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE"]) {
    if (env[name] !== undefined) hits.push(`env:${name}`);
  }
  return hits;
}
