import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSource, checkProject } from "../dist/rules.js";
import { blankStringsAndComments, lex } from "../dist/lex.js";

const rules = src => checkSource("Test.server.luau", src).map(f => `${f.rule}@${f.line}`);

test("lexer ignores keywords in strings and comments, and tracks blocks", () => {
  const blanked = blankStringsAndComments(`print("end do") -- while true do\nlocal s = [[\nfunction\n]]`);
  assert.doesNotMatch(blanked, /end|do|while|function/);
  assert.equal(blanked.split("\n").length, 4, "keeps line numbers");
  const lx = lex(`local function f()\n  for i = 1, 3 do\n    if i then\n    elseif x then\n    end\n  end\nend`);
  assert.deepEqual(lx.blocks.map(b => `${b.kind}:${b.start}-${b.end}`), ["function:1-7", "loop:2-6", "if:3-5"]);
});

test("flags remote handlers that trust their arguments", () => {
  const src = `
local Remotes = game.ReplicatedStorage.Remotes
Remotes.BuyItem.OnServerEvent:Connect(function(player, itemId, amount)
	local item = Items[itemId]
	player.leaderstats.Coins.Value -= item.Price * amount
end)`;
  assert.deepEqual(rules(src), ["remote-unvalidated@3", "client-reward@5"]);
  assert.match(checkSource("x", src)[0].message, /`amount`/);
  assert.doesNotMatch(checkSource("x", src)[0].message, /`itemId`/, "table lookup counts as validation");
});

test("accepts validated handlers", () => {
  assert.deepEqual(rules(`
Remote.OnServerEvent:Connect(function(player, itemId: string, amount)
	if typeof(itemId) ~= "string" or not Items[itemId] then return end
	if type(amount) ~= "number" or amount < 1 or amount > 10 then return end
	give(player, itemId, math.floor(amount))
end)`), []);
});

test("flags client-chosen rewards even with type checks", () => {
  assert.deepEqual(rules(`
AddCoins.OnServerEvent:Connect(function(player, amount)
	if typeof(amount) ~= "number" then return end
	player.leaderstats.Coins.Value += amount
end)`), ["client-reward@4"]);
});

test("DataStore calls need pcall, and loops are flagged", () => {
  const src = `
local store = DataStoreService:GetDataStore("Coins")
local data = store:GetAsync(key)
local ok, res = pcall(function()
	return store:GetAsync(key)
end)
for _, p in Players:GetPlayers() do
	pcall(function() playerStore:SetAsync(p.UserId, 1) end)
end
local html = HttpService:GetAsync(url)`;
  assert.deepEqual(rules(src), ["datastore-unprotected@3", "datastore-in-loop@8"]);
});

test("flags unsafe ProcessReceipt and username admin checks", () => {
  assert.deepEqual(rules(`
MarketplaceService.ProcessReceipt = function(info)
	grant(info)
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
local admins = { "Builderman", "izzy" }
if table.find(admins, player.Name) then giveAdmin(player) end
if player.Name == "Builderman" then -- owner tools
end
if player.UserId == 12345 then -- admin
end`), ["receipt-unsafe@2", "admin-by-name@7", "admin-by-name@8"]);
});

test("flags backdoors and busy loops, not loops that wait", () => {
  assert.deepEqual(rules(`
require(4876342188)
loadstring(code)()
while true do
	part.CFrame *= CFrame.Angles(0, 0.1, 0)
end
while true do task.wait(1) end
while true do
	RunService.Heartbeat:Wait()
end
local ok = require(script.Parent.Module)`), ["require-asset-id@2", "loadstring@3", "busy-loop@4"]);
});

test("flags deprecated APIs but not task.* or methods", () => {
  assert.deepEqual(checkSource("x", `wait(1)\ntask.wait(1)\nspawn(f)\nhum.Died:connect(f)\npart:Remove()\nlocal p = Instance.new("Part", workspace)\nsignal:Wait()`).map(f => f.line), [1, 3, 4, 5, 6]);
});

test("project-wide: DataStores without BindToClose", () => {
  const files = [
    { path: "Data.server.luau", source: `local s = DataStoreService:GetDataStore("x")` },
    { path: "Other.server.luau", source: `print("hi")` },
  ];
  assert.deepEqual(checkProject(files).findings.map(f => f.rule), ["no-bindtoclose"]);
  files.push({ path: "Close.server.luau", source: `--!strict\ngame:BindToClose(function() end)` });
  const r = checkProject(files);
  assert.deepEqual(r.findings, []);
  assert.equal(r.strictFiles, 1);
});
