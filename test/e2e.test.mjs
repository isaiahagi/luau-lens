import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const mcp = fileURLToPath(new URL("../dist/mcp.js", import.meta.url));
const game = fileURLToPath(new URL("./fixtures/shop-game", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("CLI scans a project folder, skips Packages, and exits 1 on high findings", () => {
  const r = run(game);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /1 script in .*: 3 high, 1 medium, 0 low/);
  assert.match(r.stdout, /src\/server\/Shop\.server\.luau:9 {2}`amount` comes from the client/);
  assert.match(r.stdout, /\[datastore-unprotected\]/);
  assert.match(r.stdout, /\[no-bindtoclose\]/);
  assert.doesNotMatch(r.stdout, /Vendor/);
  assert.equal(run(game, "--fail-on", "never").status, 0);
  assert.equal(JSON.parse(run(game, "--json", "--fail-on", "never").stdout).files, 1);
});

test("MCP server: scan_project, scan_sources and explain_rule", async () => {
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcp] }));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ["explain_rule", "scan_project", "scan_sources"]);
    const p = await client.callTool({ name: "scan_project", arguments: { path: game } });
    assert.match(p.content[0].text, /3 high/);
    const s = await client.callTool({ name: "scan_sources", arguments: { scripts: [{ path: "ServerScriptService.Admin", source: 'if player.Name == "Builderman" then -- admin\nend\nrequire(1234567)' }] } });
    assert.match(s.content[0].text, /admin-by-name/);
    assert.match(s.content[0].text, /require-asset-id/);
    assert.match(s.content[0].text, /ServerScriptService\.Admin:3/);
    const e = await client.callTool({ name: "explain_rule", arguments: { rule: "client-reward" } });
    assert.match(e.content[0].text, /exploiter sends 999999/);
    const bad = await client.callTool({ name: "scan_project", arguments: { path: game + "/nope" } });
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
  }
});
