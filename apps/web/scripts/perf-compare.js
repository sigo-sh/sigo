#!/usr/bin/env node
/* eslint-env node */
/* eslint-disable no-console */

const { execSync, spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const REPORTS_DIR = path.resolve(__dirname, "..", "perf-reports");
const DIST_DIR = path.resolve(__dirname, "..", "dist");

// CLI args
const args = process.argv.slice(2);
const command = args[0];
const testUrl = args.find((a) => a.startsWith("--url="))?.split("=")[1];
const reportName = args.find((a) => a.startsWith("--name="))?.split("=")[1];
const compareWith = args.find((a) => a.startsWith("--compare="))?.split("=")[1];

const usage = `
Performance Comparison Tool
===========================

Commands:
  capture     Build and capture performance metrics
  compare     Compare two captured reports
  list        List all captured reports

Options:
  --url=<url>       URL to test with Lighthouse (default: uses local server)
  --name=<name>     Name for the report (default: git commit hash)
  --compare=<name>  Compare current capture with a previous report

Examples:
  # Capture current performance
  node scripts/perf-compare.js capture --name=before-optimization
  
  # Capture and compare with previous
  node scripts/perf-compare.js capture --name=after-optimization --compare=before-optimization
  
  # Compare two existing reports
  node scripts/perf-compare.js compare --name=after-optimization --compare=before-optimization
  
  # Test specific H5 URL
  node scripts/perf-compare.js capture --url=http://localhost:8082/referral/landing/test?h5=true --name=h5-test

  # List all reports
  node scripts/perf-compare.js list
`;

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getGitHash() {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return `report-${Date.now()}`;
  }
}

function getGitBranch() {
  try {
    return execSync("git rev-parse --abbrev-ref HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

function getBundleStats() {
  const statsFile = path.join(DIST_DIR, "report.json");
  const distStatic = path.join(DIST_DIR, "static", "js");

  const stats = {
    totalSize: 0,
    chunks: [],
  };

  if (fs.existsSync(distStatic)) {
    const files = fs.readdirSync(distStatic).filter((f) => f.endsWith(".js"));
    files.forEach((file) => {
      const filePath = path.join(distStatic, file);
      const size = fs.statSync(filePath).size;
      stats.totalSize += size;
      stats.chunks.push({
        name: file,
        size,
        sizeKB: (size / 1024).toFixed(2),
      });
    });
    stats.chunks.sort((a, b) => b.size - a.size);
  }

  stats.totalSizeKB = (stats.totalSize / 1024).toFixed(2);
  stats.totalSizeMB = (stats.totalSize / 1024 / 1024).toFixed(2);

  return stats;
}

async function runLighthouse(url) {
  console.log(`\n🔍 Running Lighthouse on ${url}...`);

  try {
    execSync("npx lighthouse --version", { stdio: "ignore" });
  } catch {
    console.log("📦 Installing lighthouse...");
    execSync("npm install -g lighthouse", { stdio: "inherit" });
  }

  const outputPath = path.join(REPORTS_DIR, "temp-lighthouse.json");

  try {
    execSync(
      `npx lighthouse "${url}" --output=json --output-path="${outputPath}" --chrome-flags="--headless --no-sandbox" --only-categories=performance --preset=perf`,
      { stdio: "inherit" },
    );

    if (fs.existsSync(outputPath)) {
      const report = JSON.parse(fs.readFileSync(outputPath, "utf-8"));
      fs.unlinkSync(outputPath);

      return {
        score: Math.round(report.categories.performance.score * 100),
        metrics: {
          FCP: report.audits["first-contentful-paint"]?.numericValue,
          LCP: report.audits["largest-contentful-paint"]?.numericValue,
          TTI: report.audits["interactive"]?.numericValue,
          TBT: report.audits["total-blocking-time"]?.numericValue,
          CLS: report.audits["cumulative-layout-shift"]?.numericValue,
          SpeedIndex: report.audits["speed-index"]?.numericValue,
        },
      };
    }
  } catch (err) {
    console.warn("⚠️  Lighthouse failed:", err.message);
  }

  return null;
}

function buildProject() {
  console.log("\n🏗️  Building project with bundle analysis...\n");
  execSync("node scripts/build-rsbuild.js --analyze", {
    stdio: "inherit",
    cwd: path.resolve(__dirname, ".."),
  });
}

function saveReport(name, data) {
  ensureDir(REPORTS_DIR);
  const reportPath = path.join(REPORTS_DIR, `${name}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(data, null, 2));
  console.log(`\n💾 Report saved: ${reportPath}`);
  return reportPath;
}

function loadReport(name) {
  const reportPath = path.join(REPORTS_DIR, `${name}.json`);
  if (!fs.existsSync(reportPath)) {
    console.error(`❌ Report not found: ${name}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(reportPath, "utf-8"));
}

function listReports() {
  ensureDir(REPORTS_DIR);
  const files = fs.readdirSync(REPORTS_DIR).filter((f) => f.endsWith(".json"));

  if (files.length === 0) {
    console.log("\n📋 No reports found. Run 'capture' first.\n");
    return;
  }

  console.log("\n📋 Available Reports:\n");
  files.forEach((file) => {
    const report = JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, file), "utf-8"));
    const name = file.replace(".json", "");
    console.log(`  • ${name}`);
    console.log(`    Branch: ${report.git?.branch || "unknown"}`);
    console.log(`    Date: ${report.timestamp}`);
    console.log(`    Bundle: ${report.bundle?.totalSizeMB || "?"} MB`);
    console.log("");
  });
}

function formatDelta(before, after, unit = "", lowerIsBetter = true) {
  if (before == null || after == null) return "N/A";
  const delta = after - before;
  const pct = ((delta / before) * 100).toFixed(1);
  const sign = delta > 0 ? "+" : "";
  const color = lowerIsBetter
    ? delta < 0
      ? "🟢"
      : delta > 0
        ? "🔴"
        : "⚪"
    : delta > 0
      ? "🟢"
      : delta < 0
        ? "🔴"
        : "⚪";
  return `${color} ${sign}${delta.toFixed(2)}${unit} (${sign}${pct}%)`;
}

function generateComparison(before, after) {
  const b = before.bundle;
  const a = after.bundle;

  let report = `
# Performance Comparison Report

## Overview
| | Before | After |
|---|---|---|
| Report | ${before.name} | ${after.name} |
| Branch | ${before.git?.branch} | ${after.git?.branch} |
| Commit | ${before.git?.hash} | ${after.git?.hash} |
| Date | ${before.timestamp} | ${after.timestamp} |

## Bundle Size
| Metric | Before | After | Delta |
|---|---|---|---|
| Total JS | ${b.totalSizeMB} MB | ${a.totalSizeMB} MB | ${formatDelta(parseFloat(b.totalSizeMB), parseFloat(a.totalSizeMB), " MB")} |
| Total JS (KB) | ${b.totalSizeKB} KB | ${a.totalSizeKB} KB | ${formatDelta(parseFloat(b.totalSizeKB), parseFloat(a.totalSizeKB), " KB")} |
`;

  if (before.lighthouse && after.lighthouse) {
    const bl = before.lighthouse;
    const al = after.lighthouse;
    report += `
## Lighthouse Performance
| Metric | Before | After | Delta |
|---|---|---|---|
| Score | ${bl.score} | ${al.score} | ${formatDelta(bl.score, al.score, "", false)} |
| FCP | ${(bl.metrics.FCP / 1000).toFixed(2)}s | ${(al.metrics.FCP / 1000).toFixed(2)}s | ${formatDelta(bl.metrics.FCP, al.metrics.FCP, "ms")} |
| LCP | ${(bl.metrics.LCP / 1000).toFixed(2)}s | ${(al.metrics.LCP / 1000).toFixed(2)}s | ${formatDelta(bl.metrics.LCP, al.metrics.LCP, "ms")} |
| TTI | ${(bl.metrics.TTI / 1000).toFixed(2)}s | ${(al.metrics.TTI / 1000).toFixed(2)}s | ${formatDelta(bl.metrics.TTI, al.metrics.TTI, "ms")} |
| TBT | ${bl.metrics.TBT.toFixed(0)}ms | ${al.metrics.TBT.toFixed(0)}ms | ${formatDelta(bl.metrics.TBT, al.metrics.TBT, "ms")} |
| CLS | ${bl.metrics.CLS.toFixed(3)} | ${al.metrics.CLS.toFixed(3)} | ${formatDelta(bl.metrics.CLS, al.metrics.CLS)} |
`;
  }

  // Top chunks comparison
  report += `
## Top 10 Chunks (by size)
| Chunk | Before | After | Delta |
|---|---|---|---|
`;

  const beforeChunks = new Map(b.chunks.map((c) => [c.name.replace(/\.[a-f0-9]+\.js$/, ".js"), c]));
  const afterChunks = new Map(a.chunks.map((c) => [c.name.replace(/\.[a-f0-9]+\.js$/, ".js"), c]));
  const allChunkNames = [...new Set([...beforeChunks.keys(), ...afterChunks.keys()])];

  const chunkDiffs = allChunkNames
    .map((name) => {
      const bc = beforeChunks.get(name);
      const ac = afterChunks.get(name);
      return {
        name,
        before: bc?.sizeKB || "0",
        after: ac?.sizeKB || "0",
        beforeSize: bc?.size || 0,
        afterSize: ac?.size || 0,
      };
    })
    .sort((a, b) => Math.max(b.beforeSize, b.afterSize) - Math.max(a.beforeSize, a.afterSize))
    .slice(0, 10);

  chunkDiffs.forEach((c) => {
    const delta = formatDelta(parseFloat(c.before), parseFloat(c.after), " KB");
    report += `| ${c.name} | ${c.before} KB | ${c.after} KB | ${delta} |\n`;
  });

  return report;
}

async function capture() {
  const name = reportName || getGitHash();

  console.log(`\n📊 Capturing performance report: ${name}\n`);

  // Build
  buildProject();

  // Get bundle stats
  const bundle = getBundleStats();
  console.log(`\n📦 Bundle size: ${bundle.totalSizeMB} MB (${bundle.chunks.length} chunks)`);

  // Lighthouse (optional)
  let lighthouse = null;
  if (testUrl) {
    lighthouse = await runLighthouse(testUrl);
    if (lighthouse) {
      console.log(`\n🏆 Lighthouse score: ${lighthouse.score}/100`);
    }
  }

  const report = {
    name,
    timestamp: new Date().toISOString(),
    git: {
      hash: getGitHash(),
      branch: getGitBranch(),
    },
    bundle,
    lighthouse,
  };

  saveReport(name, report);

  // Compare if requested
  if (compareWith) {
    const beforeReport = loadReport(compareWith);
    const comparison = generateComparison(beforeReport, report);
    const comparisonPath = path.join(REPORTS_DIR, `compare-${compareWith}-vs-${name}.md`);
    fs.writeFileSync(comparisonPath, comparison);
    console.log(`\n📈 Comparison report: ${comparisonPath}`);
    console.log(comparison);
  }

  console.log("\n✅ Done!\n");
}

function compare() {
  if (!reportName || !compareWith) {
    console.error("❌ Both --name and --compare are required for compare command");
    console.log(usage);
    process.exit(1);
  }

  const beforeReport = loadReport(compareWith);
  const afterReport = loadReport(reportName);
  const comparison = generateComparison(beforeReport, afterReport);

  const comparisonPath = path.join(REPORTS_DIR, `compare-${compareWith}-vs-${reportName}.md`);
  fs.writeFileSync(comparisonPath, comparison);
  console.log(`\n📈 Comparison report saved: ${comparisonPath}\n`);
  console.log(comparison);
}

// Main
switch (command) {
  case "capture":
    capture();
    break;
  case "compare":
    compare();
    break;
  case "list":
    listReports();
    break;
  default:
    console.log(usage);
}
