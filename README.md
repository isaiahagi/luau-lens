# luau-lens

**Find exploit holes, DataStore mistakes and backdoors in Roblox Luau, before your players do.**

An MCP server (for Claude Code, Cursor, Claude Desktop) and a CLI that checks Roblox scripts for the mistakes that actually cost games money and players: RemoteEvents that trust the client, coins the client gets to choose, saves that fail silently, purchases that pay out twice, and free-model backdoors.

It works on **Rojo / on-disk projects** and on **games that live only in Roblox Studio**: your agent reads the scripts with Roblox Studio MCP and passes them to `scan_sources`.

## Example

```
$ luau-lens my-game
luau-lens: 1 script in my-game: 3 high, 1 medium, 0 low
0 of 1 use --!strict.

HIGH  Remote arguments used without checks  [remote-unvalidated] ×1
  Fix: Check every argument before using it: `if typeof(itemId) ~= "string" or not Items[itemId] then return end`. ...
  src/server/Shop.server.luau:8  Handler uses `amount` without checking type or range.
      Remotes.Collect.OnServerEvent:Connect(function(player, amount)

HIGH  Client decides a value the server stores  [client-reward] ×1
  src/server/Shop.server.luau:9  `amount` comes from the client and is written straight into a stored value.
      player.leaderstats.Coins.Value += amount

HIGH  DataStore call outside pcall  [datastore-unprotected] ×1
  src/server/Shop.server.luau:13  DataStore request can throw; it is not inside pcall.
      coinsStore:SetAsync(player.UserId, player.leaderstats.Coins.Value)

MEDIUM  DataStores without game:BindToClose  [no-bindtoclose] ×1
  src/server/Shop.server.luau:5  The project uses DataStores, but no script calls game:BindToClose to save on shutdown.
```

## Rules

| Rule | Severity | Finds |
| --- | --- | --- |
| `remote-unvalidated` | high | `OnServerEvent` / `OnServerInvoke` handlers that use an argument without a `typeof`, range check or table lookup |
| `client-reward` | high | A client-sent argument written into a `.Value` or `Increment…` call (coins, XP, damage) |
| `datastore-unprotected` | high | `GetAsync`, `SetAsync`, `UpdateAsync`… outside `pcall` or a retry helper |
| `receipt-unsafe` | high | `ProcessReceipt` that never returns `NotYetProcessed`, so failed grants are lost or paid twice |
| `admin-by-name` | high | Admin or permission checks against `player.Name` instead of `UserId` |
| `require-asset-id` | high | `require(1234567)`: the classic free-model backdoor |
| `loadstring` | high | `loadstring`, `getfenv`, `setfenv` |
| `busy-loop` | high | `while true do` loops that never yield |
| `datastore-in-loop` | medium | DataStore requests inside loops, which exhaust the request budget |
| `no-bindtoclose` | medium | DataStores used, but no `game:BindToClose` save on shutdown |
| `deprecated-api` | low | `wait`, `spawn`, `delay`, `:connect`, `:Remove()`, `Instance.new(class, parent)` |

Each report includes the fix. `explain_rule` gives the full reasoning for any rule.

## Install

Requires Node.js 18+.

```bash
git clone https://github.com/isaiahagi/luau-lens.git
cd luau-lens
npm install    # builds dist/
```

### MCP server

```bash
claude mcp add luau-lens -- node /absolute/path/to/luau-lens/dist/mcp.js
```

```json
{ "mcpServers": { "luau-lens": { "command": "node", "args": ["/absolute/path/to/luau-lens/dist/mcp.js"] } } }
```

| Tool | Use it for |
| --- | --- |
| `scan_project(path)` | A Rojo, Wally or other on-disk project. `Packages/`, `DevPackages/` and `node_modules/` are skipped. |
| `scan_sources(scripts)` | Scripts passed as `{path, source}`, for example read from Roblox Studio. Pass the whole game in one call so project-wide checks see every script. |
| `explain_rule(rule?)` | Why a rule matters and how to fix it; no argument lists every rule. |

**With Roblox Studio MCP**, ask your agent: *"Read every Script and ModuleScript in ServerScriptService and ReplicatedStorage with script_read, then pass them to luau-lens scan_sources."*

### CLI and CI

```bash
luau-lens src                    # or: node dist/cli.js src
luau-lens src --fail-on medium   # exit 1 on medium findings too (default: high)
luau-lens src --json
```

Exit codes: `0` clean at the chosen level, `1` findings, `2` bad usage.

## How it works and its limits

luau-lens strips comments and string contents, tracks `function`/`do`/`then`/`repeat`…`end` blocks, then applies line-based rules with that block context (inside a remote handler? inside `pcall`? inside a loop?). It's fast and has no dependencies beyond the MCP SDK, but it is **not a full type checker**:

- An argument validated in a *different* function (you pass it to `validateItem(itemId)` defined elsewhere) is still reported. Name helpers `check…`, `validate…` or `is…` and call them on the argument, and luau-lens counts that as a check.
- Handlers connected by name (`OnServerEvent:Connect(onBuy)`) are not inspected yet.
- It can't see values that only exist at runtime.

Treat findings as a review list, and run [Luau's own type checker](https://luau.org) (`--!strict`) alongside it.

## Development

```bash
npm test   # rule tests, plus end-to-end tests of the CLI and the MCP server against a sample game
```

## License

MIT
