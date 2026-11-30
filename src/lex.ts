// Just enough Luau lexing for line-based checks: blank out comments and string contents
// (so keywords inside them are ignored), then track which block each line sits in.

export interface Block {
  kind: "function" | "loop" | "if" | "do";
  /** For loops: "while", "for" or "repeat". */
  loop?: "while" | "for" | "repeat";
  start: number;
  end: number;
  /** The code on the line that opened the block. */
  header: string;
  /** True when the function is passed straight to pcall/xpcall or a retry/safe-call helper. */
  protected: boolean;
}

export interface Lexed {
  raw: string[];
  /** Same lines with comments removed and string contents replaced by spaces (quotes kept). */
  code: string[];
  blocks: Block[];
}

export function blankStringsAndComments(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  const longOpen = (at: number) => {
    const m = /^\[(=*)\[/.exec(src.slice(at, at + 64));
    return m ? m[1].length : -1;
  };
  const blank = (s: string) => s.replace(/[^\n]/g, " ");

  while (i < n) {
    const c = src[i];
    if (c === "-" && src[i + 1] === "-") {
      const level = longOpen(i + 2);
      if (level >= 0) {
        const close = "]" + "=".repeat(level) + "]";
        const endAt = src.indexOf(close, i + 4 + level);
        const stop = endAt < 0 ? n : endAt + close.length;
        out += blank(src.slice(i, stop));
        i = stop;
      } else {
        const nl = src.indexOf("\n", i);
        const stop = nl < 0 ? n : nl;
        out += blank(src.slice(i, stop));
        i = stop;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      out += c + blank(src.slice(i + 1, j)) + (src[j] === c ? c : "");
      i = src[j] === c ? j + 1 : j;
      continue;
    }
    if (c === "[") {
      const level = longOpen(i);
      if (level >= 0) {
        const close = "]" + "=".repeat(level) + "]";
        const endAt = src.indexOf(close, i + 2 + level);
        const stop = endAt < 0 ? n : endAt + close.length;
        out += '"' + blank(src.slice(i + 1, stop - 1)) + '"';
        i = stop;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

const KEYWORD = /\b(function|do|then|repeat|end|until|elseif|while|for|if)\b/g;
const PROTECTOR = /\b(x?pcall|retry\w*|\w*[Ss]afe\w*|\w*[Rr]etry\w*|try\w*)\s*\(\s*(?:[\w.:]+\s*,\s*)?$/;

export function lex(src: string): Lexed {
  const raw = src.replace(/\r\n/g, "\n").split("\n");
  const code = blankStringsAndComments(src.replace(/\r\n/g, "\n")).split("\n");
  const blocks: Block[] = [];
  const stack: Block[] = [];
  let pendingLoop: "while" | "for" | null = null;
  let inElseif = false;

  code.forEach((line, idx) => {
    const lineNo = idx + 1;
    for (const m of line.matchAll(KEYWORD)) {
      const word = m[1];
      const open = (b: Omit<Block, "start" | "end" | "header">) => stack.push({ ...b, start: lineNo, end: lineNo, header: line.trim() });
      switch (word) {
        case "function": {
          const before = line.slice(0, m.index);
          open({ kind: "function", protected: PROTECTOR.test(before) });
          break;
        }
        case "while":
        case "for":
          pendingLoop = word;
          break;
        case "do":
          if (pendingLoop) { open({ kind: "loop", loop: pendingLoop, protected: false }); pendingLoop = null; }
          else open({ kind: "do", protected: false });
          break;
        case "repeat":
          open({ kind: "loop", loop: "repeat", protected: false });
          break;
        case "elseif":
          inElseif = true;
          break;
        case "if":
          break;
        case "then":
          if (inElseif) inElseif = false;
          else open({ kind: "if", protected: false });
          break;
        case "end":
        case "until": {
          const b = stack.pop();
          if (b) { b.end = lineNo; blocks.push(b); }
          break;
        }
      }
    }
  });
  // Unclosed blocks (syntax errors) run to the end of the file.
  while (stack.length) { const b = stack.pop()!; b.end = code.length; blocks.push(b); }
  blocks.sort((a, b) => a.start - b.start || b.end - a.end);
  return { raw, code, blocks };
}

/** Blocks that contain the given line, outermost first. */
export const enclosing = (lexed: Lexed, line: number) => lexed.blocks.filter(b => b.start <= line && line <= b.end);
