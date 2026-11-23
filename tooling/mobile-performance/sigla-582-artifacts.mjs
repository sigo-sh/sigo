import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function addBlocker(blockers, code, message) {
  blockers.push({ code, message });
}

export async function readArtifact(descriptor, manifestDirectory, blockers, artifacts) {
  if (
    !descriptor ||
    !isNonEmptyString(descriptor.path) ||
    !/^[a-f0-9]{64}$/u.test(descriptor.sha256)
  ) {
    addBlocker(blockers, "artifact.descriptor", "证据产物必须有相对路径和 64 位小写 SHA256");
    return null;
  }
  if (isAbsolute(descriptor.path)) {
    addBlocker(blockers, "artifact.path", `证据路径必须相对 manifest：${descriptor.path}`);
    return null;
  }
  const absolutePath = resolve(manifestDirectory, descriptor.path);
  const lexicalRelative = relative(manifestDirectory, absolutePath);
  if (lexicalRelative.startsWith("..") || isAbsolute(lexicalRelative)) {
    addBlocker(blockers, "artifact.path", `证据路径越过 manifest 目录：${descriptor.path}`);
    return null;
  }

  try {
    const [manifestRoot, canonicalPath] = await Promise.all([
      realpath(manifestDirectory),
      realpath(absolutePath),
    ]);
    const canonicalRelative = relative(manifestRoot, canonicalPath);
    if (canonicalRelative.startsWith("..") || isAbsolute(canonicalRelative)) {
      addBlocker(blockers, "artifact.path", `证据 symlink 越过 manifest 目录：${descriptor.path}`);
      return null;
    }
    const metadata = await stat(canonicalPath);
    if (!metadata.isFile() || metadata.size === 0) throw new Error("empty or not a file");
    const contents = await readFile(canonicalPath);
    const actualSha256 = createHash("sha256").update(contents).digest("hex");
    artifacts.push({
      path: descriptor.path,
      bytes: metadata.size,
      sha256: actualSha256,
      expectedSha256: descriptor.sha256,
    });
    if (actualSha256 !== descriptor.sha256) {
      addBlocker(blockers, "artifact.sha256", `证据产物 SHA256 不匹配：${descriptor.path}`);
    }
    return contents;
  } catch {
    addBlocker(blockers, "artifact.missing", `证据产物不存在、为空或不是文件：${descriptor.path}`);
    return null;
  }
}

export async function readJsonArtifact(descriptor, manifestDirectory, blockers, artifacts, code) {
  const contents = await readArtifact(descriptor, manifestDirectory, blockers, artifacts);
  if (!contents) return null;
  try {
    return JSON.parse(contents.toString("utf8"));
  } catch {
    addBlocker(blockers, code, `结构化证据不是有效 JSON：${descriptor.path}`);
    return null;
  }
}
