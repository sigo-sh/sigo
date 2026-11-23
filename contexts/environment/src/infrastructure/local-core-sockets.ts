import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";

async function entries(path: string) {
  return readdir(path, { withFileTypes: true }).catch(() => []);
}

export async function discoverLocalCoreSockets(): Promise<string[]> {
  const explicit = process.env.HC_SOCKET;
  if (explicit) {
    if (!isAbsolute(explicit)) throw new Error("HC_SOCKET must be absolute.");
    return [explicit];
  }

  const uid = process.getuid?.();
  const runtimeRoots = [
    process.env.XDG_RUNTIME_DIR,
    process.platform === "linux" && uid !== undefined
      ? join("/run/user", String(uid))
      : undefined,
  ].filter((path): path is string => Boolean(path && isAbsolute(path)));
  const stateHome = process.env.XDG_STATE_HOME;
  const state = join(
    stateHome && isAbsolute(stateHome)
      ? stateHome
      : join(homedir(), ".local", "state"),
    "herdr-core",
  );
  const discovered = await Promise.all(
    [...new Set(runtimeRoots.map((path) => join(path, "herdr-core")))].map(
      async (path) =>
        (await entries(path))
          .filter(
            (entry) =>
              entry.isSocket() &&
              entry.name.endsWith(".sock") &&
              !entry.name.includes(".holder."),
          )
          .map(({ name }) => join(path, name)),
    ),
  );
  const stateSockets = await Promise.all(
    (await entries(state))
      .filter((entry) => entry.isDirectory())
      .map(async ({ name }) => {
        const path = join(state, name, name + ".sock");
        return (await lstat(path).catch(() => undefined))?.isSocket()
          ? [path]
          : [];
      }),
  );
  const session = process.env.HC_SESSION;
  const paths = [...discovered.flat(), ...stateSockets.flat()].filter(
    (path) => !session || basename(path) === session + ".sock",
  );
  const resolved = await Promise.all(
    paths.map(
      async (path) => [await realpath(path).catch(() => path), path] as const,
    ),
  );
  const sockets = new Map<string, string>();
  for (const [identity, path] of resolved) {
    const known = sockets.get(identity);
    if (!known || path.length < known.length) sockets.set(identity, path);
  }
  return [...sockets.values()].sort();
}
