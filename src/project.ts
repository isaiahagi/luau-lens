import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { RULES, type ProjectReport, type SourceFile } from "./rules.js";

const SKIP_DIRS = new Set(["node_modules", ".git", "Packages", "DevPackages", "ServerPackages", "_Index", ".vscode", "dist", "build"]);

/** Reads every .lua/.luau file under a folder (a Rojo project, a Wally project, or any script folder). */
export function readProject(root: string, limit = 5000): SourceFile[] {
  if (statSync(root).isFile()) return [{ path: root, source: readFileSync(root, "utf8") }];
  const files: SourceFile[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= limit) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (/\.luau?$/i.test(entry.name)) {
        files.push({ path: relative(root, full).replace(/\\/g, "/"), source: readFileSync(full, "utf8") });
      }
    }
  };
  walk(root);
  return files;
}

export function formatReport(r: ProjectReport, label: string): string {
  if (!r.files) return `luau-lens: no .lua or .luau files found in ${label}.`;
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of r.findings) counts[f.severity]++;
  const out = [
    `luau-lens: ${r.files} script${r.files === 1 ? "" : "s"} in ${label}: ${counts.high} high, ${counts.medium} medium, ${counts.low} low`,
    `${r.strictFiles} of ${r.files} use --!strict.`,
  ];
  if (!r.findings.length) return [...out, "No problems found."].join("\n");

  const byRule = new Map<string, typeof r.findings>();
  for (const f of r.findings) byRule.set(f.rule, [...(byRule.get(f.rule) ?? []), f]);
  for (const [rule, list] of byRule) {
    const info = RULES.find(x => x.id === rule)!;
    out.push("", `${info.severity.toUpperCase()}  ${info.title}  [${rule}] ×${list.length}`, `  Fix: ${info.fix}`);
    for (const f of list.slice(0, 15)) out.push(`  ${f.file}:${f.line}  ${f.message}`, `      ${f.code}`);
    if (list.length > 15) out.push(`  … ${list.length - 15} more`);
  }
  return out.join("\n");
}
