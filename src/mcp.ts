#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { checkProject, RULES } from "./rules.js";
import { formatReport, readProject } from "./project.js";

const server = new McpServer(
  { name: "luau-lens", version: "0.1.0" },
  {
    instructions:
      "Static checks for Roblox Luau. Use scan_project for Rojo or other on-disk projects. For games that live in Roblox Studio, " +
      "read the scripts first (for example with Roblox Studio MCP's script_read) and pass them to scan_sources.",
  },
);
const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });

server.registerTool(
  "scan_project",
  {
    title: "Scan a Luau project folder",
    description:
      "Scans every .lua/.luau file under a folder for exploit holes (unvalidated RemoteEvents, client-chosen rewards), DataStore mistakes " +
      "(no pcall, requests in loops, no BindToClose, unsafe ProcessReceipt), backdoors (require by asset ID, loadstring), username-based admin checks, " +
      "loops that never yield and deprecated APIs. Skips Packages and node_modules.",
    inputSchema: { path: z.string().describe("Absolute path to the project folder or a single script file.") },
  },
  async ({ path }) => {
    try {
      return text(formatReport(checkProject(readProject(path)), path));
    } catch (err) {
      return text(`Could not read ${path}: ${(err as Error).message}`, true);
    }
  },
);

server.registerTool(
  "scan_sources",
  {
    title: "Scan Luau scripts passed as text",
    description:
      "Runs the same checks on scripts you pass in, such as scripts read from Roblox Studio. Pass every script of the game in one call " +
      "so project-wide checks (like BindToClose) see all of them.",
    inputSchema: {
      scripts: z.array(z.object({
        path: z.string().describe("Where the script lives, e.g. ServerScriptService.DataManager. Used in the report."),
        source: z.string().describe("The script's full source code."),
      })).min(1).max(2000).describe("Scripts to scan."),
    },
  },
  async ({ scripts }) => text(formatReport(checkProject(scripts), `${scripts.length} script${scripts.length === 1 ? "" : "s"}`)),
);

server.registerTool(
  "explain_rule",
  {
    title: "Explain a luau-lens rule",
    description: "Explains why a rule matters and how to fix what it found. Call with no rule to list every rule.",
    inputSchema: { rule: z.string().optional().describe("Rule id from a report, e.g. remote-unvalidated.") },
  },
  async ({ rule }) => {
    if (!rule) return text(RULES.map(r => `${r.id} (${r.severity}): ${r.title}`).join("\n"));
    const r = RULES.find(x => x.id === rule);
    if (!r) return text(`No rule named ${rule}. Rules: ${RULES.map(x => x.id).join(", ")}.`, true);
    return text(`${r.title} [${r.id}, ${r.severity}]\n\nWhy it matters: ${r.why}\n\nHow to fix: ${r.fix}`);
  },
);

await server.connect(new StdioServerTransport());
