import { XMLParser, XMLValidator } from "fast-xml-parser";

import type { EvidenceStatus } from "./model.types";
import { isRecord } from "./snapshot-schema";

export interface MaestroJUnitCase {
  className: string;
  name: string;
  status: EvidenceStatus;
  durationMs: number;
  error?: string;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function readFailure(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (!isRecord(value)) return undefined;
  const message = typeof value["message"] === "string" ? value["message"].trim() : "";
  const detail = typeof value["#text"] === "string" ? value["#text"].trim() : "";
  return [message, detail].filter(Boolean).join("\n") || undefined;
}

function readTestCase(value: unknown): MaestroJUnitCase {
  if (!isRecord(value) || typeof value["name"] !== "string") {
    throw new Error("Maestro JUnit testcase 缺少 name");
  }
  if (typeof value["classname"] !== "string") {
    throw new Error(`Maestro JUnit testcase 缺少 classname：${value["name"]}`);
  }
  const seconds = Number(value["time"] ?? 0);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`Maestro JUnit testcase duration 无效：${value["name"]}`);
  }
  const failure = value["failure"] ?? value["error"];
  const status: EvidenceStatus =
    failure !== undefined ? "failed" : value["skipped"] !== undefined ? "skipped" : "passed";
  const error = readFailure(failure);

  return {
    className: value["classname"],
    name: value["name"],
    status,
    durationMs: Math.round(seconds * 1000),
    ...(error ? { error } : {}),
  };
}

function collectTestCases(value: unknown): MaestroJUnitCase[] {
  if (!isRecord(value)) return [];
  const ownCases = asArray(value["testcase"]).map(readTestCase);
  const childCases = asArray(value["testsuite"]).flatMap(collectTestCases);
  return [...ownCases, ...childCases];
}

export function parseMaestroJUnit(xml: string): MaestroJUnitCase[] {
  const validation = XMLValidator.validate(xml);
  if (validation !== true) throw new Error("Maestro JUnit XML 无效");
  const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" }).parse(
    xml,
  ) as unknown;
  if (!isRecord(parsed)) throw new Error("Maestro JUnit XML 无效");
  const cases = collectTestCases(parsed["testsuites"] ?? parsed["testsuite"]);
  if (cases.length === 0) throw new Error("Maestro JUnit XML 没有 testcase");
  return cases;
}
