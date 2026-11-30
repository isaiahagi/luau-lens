#!/usr/bin/env node
import { checkProject, type Severity } from "./rules.js";
import { formatReport, readProject } from "./project.js";

const HELP = `luau-lens: find exploit holes, DataStore mistakes and backdoors in Roblox Luau

Usage
  luau-lens [folder or file]     scan .lua/.luau files (default: current folder)

Options
  --fail-on <level>   high (default), medium, low or never: exit 1 at this level or above
  --json              print JSON
  -h, --help          show this help`;

const ORDER: Severity[] = ["high", "medium", "low"];

function main(argv: string[]): number {
  let target = ".";
  let failOn: Severity | "never" = "high";
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") { console.log(HELP); return 0; }
    else if (a === "--json") json = true;
    else if (a === "--fail-on") {
      const v = argv[++i];
      if (v !== "never" && !ORDER.includes(v as Severity)) throw new Error("--fail-on must be high, medium, low or never");
      failOn = v as Severity | "never";
    } else if (a.startsWith("-")) throw new Error(`Unknown option ${a}. Run luau-lens --help.`);
    else target = a;
  }
  const report = checkProject(readProject(target));
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report, target));
  if (failOn === "never") return 0;
  return report.findings.some(f => ORDER.indexOf(f.severity) <= ORDER.indexOf(failOn as Severity)) ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  console.error(`luau-lens: ${(err as Error).message}`);
  process.exitCode = 2;
}
