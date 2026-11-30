import { enclosing, lex } from "./lex.js";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  rule: string;
  severity: Severity;
  file: string;
  line: number;
  message: string;
  code: string;
}

export interface RuleInfo {
  id: string;
  severity: Severity;
  title: string;
  why: string;
  fix: string;
}

export const RULES: RuleInfo[] = [
  {
    id: "remote-unvalidated", severity: "high", title: "Remote arguments used without checks",
    why: "Exploiters can fire any RemoteEvent with any values: wrong types, NaN, huge numbers, other players' objects. A handler that trusts its arguments can be crashed or abused.",
    fix: "Check every argument before using it: `if typeof(itemId) ~= \"string\" or not Items[itemId] then return end`. Look IDs up in a server-side table instead of trusting client data.",
  },
  {
    id: "client-reward", severity: "high", title: "Client decides a value the server stores",
    why: "If a client-sent number goes straight into a Value (coins, XP, damage), an exploiter sends 999999.",
    fix: "Send intent only (\"I clicked\", \"buy sword\"). The server works out the amount from its own config and state.",
  },
  {
    id: "datastore-unprotected", severity: "high", title: "DataStore call outside pcall",
    why: "DataStore requests fail routinely (throttling, outages). An unprotected call throws, which can stop a save loop or leave a player with no data.",
    fix: "Wrap it: `local ok, result = pcall(function() return store:GetAsync(key) end)`, handle `not ok`, and retry with backoff.",
  },
  {
    id: "datastore-in-loop", severity: "medium", title: "DataStore call inside a loop",
    why: "Each server has a per-minute request budget. Looping over players or keys with Async calls hits it fast and requests start failing.",
    fix: "Cache data in a table on join, write on an interval and on leave, and use UpdateAsync once per player rather than per item.",
  },
  {
    id: "no-bindtoclose", severity: "medium", title: "DataStores without game:BindToClose",
    why: "When a server shuts down, PlayerRemoving may not finish saving. Players lose progress on updates and shutdowns.",
    fix: "Call `game:BindToClose(function() ... save every player ... end)` and wait for the saves to finish.",
  },
  {
    id: "receipt-unsafe", severity: "high", title: "ProcessReceipt never returns NotYetProcessed",
    why: "If granting or saving fails and you still return PurchaseGranted, the player paid and got nothing. Without a receipt record, a retry can pay out twice.",
    fix: "Record each PurchaseId in a DataStore, grant once, and return `Enum.ProductPurchaseDecision.NotYetProcessed` whenever anything fails so Roblox retries.",
  },
  {
    id: "admin-by-name", severity: "high", title: "Permission check by username",
    why: "Usernames can be changed and then taken by someone else. A name-based admin list can hand admin powers to a stranger.",
    fix: "Compare `player.UserId` against a list of numeric user IDs on the server.",
  },
  {
    id: "busy-loop", severity: "high", title: "Loop that never yields",
    why: "A `while true do` loop with no wait freezes the script (and the server or client) and times out.",
    fix: "Add `task.wait()` inside the loop, or replace it with an event such as `RunService.Heartbeat:Connect`.",
  },
  {
    id: "require-asset-id", severity: "high", title: "require() of an asset ID",
    why: "Requiring a module by asset ID loads code from outside your game at runtime. It is the most common Roblox backdoor in free models.",
    fix: "Delete it unless you published that module yourself. Copy trusted modules into ReplicatedStorage or ServerScriptService and require them by path.",
  },
  {
    id: "loadstring", severity: "high", title: "loadstring() or getfenv/setfenv",
    why: "loadstring runs arbitrary code and is a backdoor sign. getfenv/setfenv are used to hide code and turn off Luau optimisations.",
    fix: "Remove it. If it came with a free model, check the rest of that model for scripts you didn't write.",
  },
  {
    id: "deprecated-api", severity: "low", title: "Deprecated API",
    why: "wait(), spawn() and delay() are throttled and imprecise; :connect() and :Remove() are deprecated; Instance.new with a parent argument is slower.",
    fix: "Use task.wait, task.spawn and task.delay, :Connect, :Destroy, and set .Parent last.",
  },
];

// A request on a variable whose name mentions a store or data (playerStore, CoinsDataStore, ds...),
// or any SetAsync/UpdateAsync/IncrementAsync, which only exist on data and memory stores.
const STORE_CALL =
  /\b\w*(?:DataStore|Store|store|Data|data|DS|ds|Ds)\w*\s*:\s*(?:GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync|GetSortedAsync|ListKeysAsync|GetVersionAsync|ListVersionsAsync)\s*\(|:(?:SetAsync|UpdateAsync|IncrementAsync)\s*\(/;
const YIELD = /\b(?:task\.wait|wait|task\.defer)\s*\(|:Wait\s*\(|\bcoroutine\.yield\b|\bWaitForChild\b|Async\s*\(|\b(?:Heartbeat|RenderStepped|Stepped|PreSimulation|PostSimulation)\b/;

function handlerParams(header: string): string[] | null {
  const m = header.match(/OnServer(?:Event|Invoke)\b.*?function\s*\(([^)]*)\)/);
  if (!m) return null;
  return m[1].split(",").map(s => s.trim().split(":")[0].trim()).filter(Boolean).slice(1).filter(p => p !== "...");
}

function validated(name: string, body: string): boolean {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `\\b(?:typeof|type|tonumber|tostring|assert|math\\.clamp|math\\.floor|t\\.\\w+|check\\w*|validate\\w*|is\\w+)\\s*\\([^)]*\\b${n}\\b` +
    `|\\bnot\\s+${n}\\b|\\b${n}\\s*[~=]=|[~=]=\\s*${n}\\b|\\[\\s*${n}\\s*\\]|\\b${n}\\s*[<>]=?|[<>]=?\\s*${n}\\b|\\b${n}\\s*:\\s*IsA\\s*\\(`,
  ).test(body);
}

export function checkSource(file: string, src: string): Finding[] {
  const lx = lex(src);
  const out: Finding[] = [];
  const add = (rule: string, line: number, message: string) => {
    const info = RULES.find(r => r.id === rule)!;
    out.push({ rule, severity: info.severity, file, line, message, code: (lx.raw[line - 1] ?? "").trim().slice(0, 160) });
  };
  const fnBlocks = lx.blocks.filter(b => b.kind === "function");

  // Remote handlers: unvalidated arguments and client-chosen values.
  for (const b of fnBlocks) {
    const params = handlerParams(b.header);
    if (!params?.length) continue;
    const bodyLines = lx.code.slice(b.start, b.end - 1);
    const body = bodyLines.join("\n");
    const unchecked = params.filter(p => new RegExp(`\\b${p}\\b`).test(body) && !validated(p, body));
    if (unchecked.length) add("remote-unvalidated", b.start, `Handler uses ${unchecked.map(p => `\`${p}\``).join(", ")} without checking type or range.`);
    bodyLines.forEach((line, i) => {
      for (const p of params) {
        if (new RegExp(`\\.Value\\s*(?:[-+*/]?=)[^=].*\\b${p}\\b|:Increment\\w*\\s*\\([^)]*\\b${p}\\b`).test(line)) {
          add("client-reward", b.start + 1 + i, `\`${p}\` comes from the client and is written straight into a stored value.`);
          break;
        }
      }
    });
  }

  lx.code.forEach((line, idx) => {
    const n = idx + 1;
    const around = enclosing(lx, n);

    if (STORE_CALL.test(line)) {
      const guarded = /\bx?pcall\s*\(/.test(line) || around.some(b => b.kind === "function" && b.protected);
      if (!guarded) add("datastore-unprotected", n, "DataStore request can throw; it is not inside pcall.");
      if (around.some(b => b.kind === "loop")) add("datastore-in-loop", n, "DataStore request inside a loop can exhaust the per-minute request budget.");
    }

    if (/\bProcessReceipt\s*=/.test(line) && !/NotYetProcessed/.test(src)) {
      add("receipt-unsafe", n, "ProcessReceipt is set, but nothing returns Enum.ProductPurchaseDecision.NotYetProcessed.");
    }

    const rawLine = lx.raw[idx];
    if (/\.Name\s*[~=]=\s*["']|["'][^"']+["']\s*[~=]=\s*[\w.]*\.Name\b|table\.find\s*\([^)]*,\s*[\w.]*\.Name\s*\)|\[\s*[\w.]*(?:[Pp]layer|plr|user)\w*\.Name\s*\]/.test(rawLine) &&
        /\b(admin|owner|mod|dev|staff|whitelist|allowed|perm|vip|creator|ban)\w*/i.test(rawLine + " " + (lx.raw[idx - 1] ?? ""))) {
      add("admin-by-name", n, "Permission check compares usernames; use player.UserId.");
    }

    if (/\brequire\s*\(\s*\d{5,}\s*\)/.test(line)) add("require-asset-id", n, "Loads a module by asset ID from outside the game.");
    if (/\b(loadstring|getfenv|setfenv)\s*\(/.test(line)) add("loadstring", n, `Uses ${line.match(/\b(loadstring|getfenv|setfenv)\b/)![1]}().`);

    const deprecated: string[] = [];
    if (/(?<![\w.:])(wait|spawn|delay)\s*\(/.test(line)) deprecated.push(`${line.match(/(?<![\w.:])(wait|spawn|delay)\s*\(/)![1]}() → task.${line.match(/(?<![\w.:])(wait|spawn|delay)\s*\(/)![1]}()`);
    if (/:connect\s*\(/.test(line)) deprecated.push(":connect → :Connect");
    if (/:Remove\s*\(\s*\)/.test(line)) deprecated.push(":Remove() → :Destroy()");
    if (/Instance\.new\s*\(\s*"[^"]*"\s*,/.test(line)) deprecated.push("Instance.new(class, parent) → set .Parent last");
    if (deprecated.length) add("deprecated-api", n, deprecated.join("; "));
  });

  // Loops that never yield.
  for (const b of lx.blocks.filter(b => b.kind === "loop" && b.loop !== "for")) {
    const infinite = b.loop === "while" ? /\bwhile\s+(true|1)\s+do\b/.test(b.header) : /\buntil\s+(false|nil)\b/.test(lx.code[b.end - 1] ?? "");
    if (!infinite) continue;
    const body = lx.code.slice(b.start - 1, b.end).join("\n");
    if (!YIELD.test(body)) add("busy-loop", b.start, "Infinite loop with no task.wait() or other yield.");
  }

  return out.sort((a, b) => a.line - b.line);
}

export interface SourceFile { path: string; source: string }

export interface ProjectReport {
  files: number;
  findings: Finding[];
  strictFiles: number;
}

export function checkProject(files: SourceFile[]): ProjectReport {
  const findings = files.flatMap(f => checkSource(f.path, f.source));
  const usesStores = files.find(f => /:GetDataStore\s*\(|:GetOrderedDataStore\s*\(|ProfileStore|ProfileService/.test(f.source));
  if (usesStores && !files.some(f => /:BindToClose\s*\(/.test(f.source))) {
    const line = usesStores.source.split("\n").findIndex(l => /GetDataStore|GetOrderedDataStore|ProfileStore|ProfileService/.test(l)) + 1;
    findings.push({ rule: "no-bindtoclose", severity: "medium", file: usesStores.path, line, message: "The project uses DataStores, but no script calls game:BindToClose to save on shutdown.", code: usesStores.source.split("\n")[line - 1]?.trim() ?? "" });
  }
  const strictFiles = files.filter(f => /^\s*--!strict/m.test(f.source.split("\n").slice(0, 3).join("\n"))).length;
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return { files: files.length, findings, strictFiles };
}
