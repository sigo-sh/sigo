import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, posix } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

async function plistValue(infoPlistPath, key) {
  const { stdout } = await execFileAsync("plutil", [
    "-extract",
    key,
    "raw",
    "-o",
    "-",
    infoPlistPath,
  ]);
  return stdout.trim();
}

function assertSafeArchiveEntries(entries) {
  for (const entry of entries) {
    const normalized = posix.normalize(entry);
    if (isAbsolute(entry) || normalized === ".." || normalized.startsWith("../")) {
      throw new Error(`IPA 含越界路径：${entry}`);
    }
  }
}

export async function inspectSignedIpa(ipaPath) {
  if (extname(ipaPath).toLowerCase() !== ".ipa") {
    throw new Error("候选包必须是 .ipa 文件");
  }

  const extractionDirectory = await mkdtemp(join(tmpdir(), "sigla-582-ipa-"));
  try {
    const { stdout: listing } = await execFileAsync("unzip", ["-Z1", ipaPath]);
    assertSafeArchiveEntries(listing.split("\n").filter(Boolean));
    await execFileAsync("unzip", ["-qq", ipaPath, "-d", extractionDirectory]);

    const payloadDirectory = join(extractionDirectory, "Payload");
    const applications = (await readdir(payloadDirectory, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory() && entry.name.endsWith(".app"),
    );
    if (applications.length !== 1) throw new Error("IPA 的 Payload 必须恰好包含一个 .app");

    const applicationPath = join(payloadDirectory, applications[0].name);
    const infoPlistPath = join(applicationPath, "Info.plist");
    const [supportedPlatform, platformName, bundleIdentifier, shortVersion, buildVersion] =
      await Promise.all([
        plistValue(infoPlistPath, "CFBundleSupportedPlatforms.0"),
        plistValue(infoPlistPath, "DTPlatformName"),
        plistValue(infoPlistPath, "CFBundleIdentifier"),
        plistValue(infoPlistPath, "CFBundleShortVersionString"),
        plistValue(infoPlistPath, "CFBundleVersion"),
      ]);

    await execFileAsync("codesign", ["--verify", "--deep", "--strict", applicationPath]);
    const { stderr: signatureDetails } = await execFileAsync("codesign", [
      "--display",
      "--verbose=4",
      applicationPath,
    ]);
    const teamIdentifier = signatureDetails.match(/^TeamIdentifier=(.+)$/mu)?.[1] ?? null;
    const signature = signatureDetails.match(/^Signature=(.+)$/mu)?.[1] ?? null;
    const authorities = [...signatureDetails.matchAll(/^Authority=(.+)$/gmu)].map(
      (match) => match[1],
    );

    return {
      supportedPlatform,
      platformName,
      bundleIdentifier,
      version: `${shortVersion} (${buildVersion})`,
      teamIdentifier,
      signature,
      authorities,
      signed: signature !== "adhoc" && teamIdentifier !== null && authorities.length > 0,
    };
  } finally {
    await rm(extractionDirectory, { recursive: true, force: true });
  }
}
