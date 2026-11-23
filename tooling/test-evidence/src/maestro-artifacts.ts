import { existsSync, readdirSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";

import type { ArtifactReference } from "./model.types";

function listFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? listFiles(path) : [path];
    })
    .sort();
}

function toArtifact(path: string, artifactDirectory: string): ArtifactReference {
  const extension = extname(path).toLowerCase();
  const relativePath = relative(artifactDirectory, path).replaceAll("\\", "/");
  const isLog = relativePath.split("/").includes("logs");
  if ([".png", ".jpg", ".jpeg"].includes(extension)) {
    return {
      name: `Maestro screenshot: ${basename(path)}`,
      path,
      mimeType: extension === ".png" ? "image/png" : "image/jpeg",
      role: "screenshot",
    };
  }
  return {
    name: isLog ? `Maestro log: ${basename(path)}` : `Maestro artifact: ${relativePath}`,
    path,
    mimeType: extension === ".json" ? "application/json" : "text/plain",
    role: isLog ? "log" : "other",
  };
}

export function collectMaestroArtifacts(
  flowPath: string,
  junitPath: string,
  artifactDirectory: string,
): ArtifactReference[] {
  return [
    { name: "Maestro Flow", path: flowPath, mimeType: "application/yaml", role: "source" },
    { name: "Maestro JUnit", path: junitPath, mimeType: "application/xml", role: "result" },
    ...listFiles(artifactDirectory).map((path) => toArtifact(path, artifactDirectory)),
  ];
}
