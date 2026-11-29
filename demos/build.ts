#!/usr/bin/env bun

import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";

type Style = { c?: string; b?: boolean; d?: boolean; u?: boolean; bg?: string };
type Span = Style & { t: string };
type Line = Span[];
type Frame = { lines: Line[]; ms: number };
type Demo = { name: string; title: string; cols: number; rows: number; frames: Frame[] };

const C = {
  bg: "#1e1e2e",
  bar: "#181825",
  fg: "#cdd6f4",
  dim: "#7f849c",
  green: "#a6e3a1",
  red: "#f38ba8",
  yellow: "#f9e2af",
  blue: "#89b4fa",
  accent: "#d97757",
  code: "#b4befe",
  press: "#45475a",
  border: "#585b70",
};

const CHAR_W = 8.4;
const LINE_H = 20;
const PAD_X = 16;
const PAD_TOP = 54;
const PAD_BOTTOM = 16;
const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

const s = (t: string, style: Style = {}): Span => ({ t, ...style });
const L = (...spans: (Span | string)[]): Line => spans.map(one => (typeof one === "string" ? s(one) : one));
const blank: Line = [];

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function drawLine(line: Line, row: number): string {
  const y = PAD_TOP + row * LINE_H;
  let col = 0;
  const parts: string[] = [];
  for (const span of line) {
    const x = PAD_X + col * CHAR_W;
    const width = [...span.t].length * CHAR_W;
    if (span.bg) {
      parts.push(`<rect x="${x - 2}" y="${y - 15}" width="${width + 4}" height="${LINE_H}" rx="3" fill="${span.bg}"/>`);
    }
    const fill = span.c ?? (span.d ? C.dim : C.fg);
    const attrs = [`x="${x}"`, `y="${y}"`, `fill="${fill}"`, `textLength="${width.toFixed(1)}"`, `lengthAdjust="spacingAndGlyphs"`];
    if (span.b) attrs.push(`font-weight="700"`);
    if (span.u) attrs.push(`text-decoration="underline"`);
    if (span.t.trim()) parts.push(`<text ${attrs.join(" ")}>${escape(span.t)}</text>`);
    col += [...span.t].length;
  }

  return parts.join("");
}

function drawFrame(frame: Frame): string {
  return frame.lines.map(drawLine).join("\n");
}

function chrome(demo: Demo, body: string, style = ""): string {
  const width = Math.ceil(PAD_X * 2 + demo.cols * CHAR_W);
  const height = PAD_TOP + (demo.rows - 1) * LINE_H + PAD_BOTTOM + 6;
  const dots = [C.red, C.yellow, C.green].map((fill, i) => `<circle cx="${20 + i * 18}" cy="15" r="5.5" fill="${fill}"/>`).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(demo.title)}">
<title>${escape(demo.title)}</title>
<style>text{font-family:${FONT};font-size:14px;white-space:pre}${style}</style>
<rect width="${width}" height="${height}" rx="10" fill="${C.bg}"/>
<rect width="${width}" height="30" rx="10" fill="${C.bar}"/><rect y="20" width="${width}" height="10" fill="${C.bar}"/>
${dots}<text x="${width / 2}" y="20" fill="${C.dim}" text-anchor="middle" style="font-size:12px">${escape(demo.title)}</text>
${body}
</svg>
`;
}

function animated(demo: Demo): string {
  demo.frames.forEach((frame, f) =>
    frame.lines.forEach((line, row) => {
      const width = line.reduce((n, span) => n + [...span.t].length, 0);
      if (width > demo.cols) throw new Error(`${demo.name} frame ${f} row ${row} is ${width} wide, over ${demo.cols}`);
      if (row >= demo.rows) throw new Error(`${demo.name} frame ${f} has more than ${demo.rows} rows`);
    }),
  );
  const total = demo.frames.reduce((sum, frame) => sum + frame.ms, 0);
  let start = 0;
  const styles: string[] = [];
  const groups: string[] = [];
  demo.frames.forEach((frame, i) => {
    const from = (start / total) * 100;
    const to = ((start + frame.ms) / total) * 100;
    start += frame.ms;
    const stops = [
      from > 0 ? `0%,${(from - 0.001).toFixed(3)}%{opacity:0}` : "",
      `${from.toFixed(3)}%,${(to - 0.001).toFixed(3)}%{opacity:1}`,
      to < 100 ? `${to.toFixed(3)}%,100%{opacity:0}` : "",
    ].filter(Boolean);
    styles.push(`@keyframes f${i}{${stops.join("")}}.f${i}{opacity:${i === demo.frames.length - 1 ? 1 : 0};animation:f${i} ${total}ms step-end infinite}`);
    groups.push(`<g class="f${i}">\n${drawFrame(frame)}\n</g>`);
  });

  return chrome(demo, groups.join("\n"), styles.join(""));
}

const SGR = /\x1b\[([0-9;]*)m/y;
const OSC8 = /\x1b\]8;;([^\x07]*)\x07/y;
const ANSI_COLORS: Record<string, string> = { "31": C.red, "32": C.green, "33": C.yellow };

function fromAnsi(text: string): Line {
  const line: Line = [];
  let style: Style = {};
  let link = false;
  let i = 0;
  let buffer = "";
  const flush = () => {
    if (buffer) line.push({ t: buffer, ...style, ...(link ? { u: true } : {}) });
    buffer = "";
  };
  while (i < text.length) {
    SGR.lastIndex = i;
    const sgr = SGR.exec(text);
    if (sgr) {
      flush();
      for (const code of (sgr[1] || "0").split(";")) {
        if (code === "0") style = {};
        else if (code === "1") style = { ...style, b: true };
        else if (code === "2") style = { ...style, d: true };
        else if (ANSI_COLORS[code]) style = { ...style, c: ANSI_COLORS[code] };
      }
      i = SGR.lastIndex;
      continue;
    }
    OSC8.lastIndex = i;
    const osc = OSC8.exec(text);
    if (osc) {
      flush();
      link = osc[1] !== "";
      i = OSC8.lastIndex;
      continue;
    }
    buffer += text[i];
    i++;
  }
  flush();

  return line;
}

function pad(line: Line, cols: number, right: Line): Line {
  const used = line.reduce((n, span) => n + [...span.t].length, 0);
  const rightWidth = right.reduce((n, span) => n + [...span.t].length, 0);

  return [...line, s(" ".repeat(Math.max(1, cols - used - rightWidth))), ...right];
}

async function statusLines(cols: number, buttonWidth: number): Promise<Line[]> {
  const home = mkdtempSync(join(tmpdir(), "statusline-demo-"));
  const sessionId = "demo-session";
  const now = Date.now();
  const hhmm = (offsetMin: number) => new Date(now + offsetMin * 60_000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const footer = {
    calendar: [
      { text: `◷ ${hhmm(25)} Design review (in 25m)`, url: "https://example.com/meet/a" },
      { text: `${hhmm(120)} Team sync`, url: "https://example.com/meet/b" },
      { text: `${hhmm(240)} 1:1`, url: null },
    ],
    buttonWidth,
    isCompact: false,
    at: now,
  };
  mkdirSync(join(home, ".claude", "cache", "activity-footer"), { recursive: true });
  mkdirSync(join(home, ".claude", "sessions"), { recursive: true });
  writeFileSync(join(home, ".claude", "cache", "activity-footer", `${sessionId}.json`), JSON.stringify(footer));
  const agents = [{ state: "working" }, { state: "blocked" }, { state: "blocked" }, { state: "done" }, { state: "done" }, { state: "done" }];
  writeFileSync(join(home, ".claude", "cache", "agents.json"), JSON.stringify({ at: now, agents }));
  const sessions: [string, string][] = [["a", "busy"], ["b", "busy"], ["c", "idle"], ["d", "idle"], ["e", "idle"]];
  for (const [name, status] of sessions) {
    writeFileSync(join(home, ".claude", "sessions", `${name}.json`), JSON.stringify({ pid: process.pid, status }));
  }
  const input = {
    session_id: sessionId,
    model: { display_name: "Opus 5.5" },
    effort: { level: "high" },
    context_window: { used_percentage: 38 },
    rate_limits: { five_hour: { used_percentage: 54, resets_at: Math.floor(now / 1000) + 2 * 3600 }, seven_day: { used_percentage: 83, resets_at: Math.floor(now / 1000) + 3 * 86400 } },
    cost: { total_cost_usd: 4.27 },
  };
  const script = join(dirname(import.meta.dir), "statusline", "statusline.ts");
  const ran = Bun.spawnSync(["bun", script], { stdin: Buffer.from(JSON.stringify(input)), env: { ...process.env, HOME: home, COLUMNS: String(cols) } });
  if (ran.exitCode !== 0) throw new Error(`statusline.ts failed: ${ran.stderr.toString()}`);

  return ran.stdout.toString().trimEnd().split("\n").map(fromAnsi);
}

function promptBox(cols: number, text = ""): Line[] {
  const inner = cols - 2;
  return [
    L(s("╭" + "─".repeat(inner) + "╮", { c: C.border })),
    L(s("│", { c: C.border }), s(" > ", { c: C.dim }), s(text.padEnd(inner - 3)), s("│", { c: C.border })),
    L(s("╰" + "─".repeat(inner) + "╯", { c: C.border })),
  ];
}

type Reply = "progress" | "result" | "question";
const REPLY_ICON: Record<Reply, Span> = { progress: s("▸ ", { d: true }), result: s("✓ ", { c: C.green }), question: s("? ", { c: C.yellow }) };

const user = (text: string): Line => L(s("> ", { c: C.dim }), s(text, { d: true }));
const claude = (text: string, kind: Reply = "progress"): Line => L(REPLY_ICON[kind], s(text));
const indent = (...spans: (Span | string)[]): Line => L(s("  "), ...spans);
const button = (label: string, pressed = false): Span => s(label, pressed ? { c: C.fg, bg: C.press, b: true } : { c: C.blue });
const gap = s("   ");
const width = (line: Line) => line.reduce((n, span) => n + [...span.t].length, 0);
const padTo = (line: Line, cols: number): Line => [...line, s(" ".repeat(Math.max(0, cols - width(line))))];

function pane(title: string, body: Line[], cols: number, subtitle = ""): Line[] {
  const inner = cols - 4;
  const label = [title.toLowerCase().split("").join(" "), ...(subtitle ? [subtitle] : [])].join(" · ");
  const side = Math.max(0, inner - 1 - label.length - 2);
  const left = Math.floor(side / 2);
  const rule = s(`${"─".repeat(left)} ${label} ${"─".repeat(side - left)}`, { d: true });
  const row = (line: Line): Line => [s("│ ", { c: C.border }), ...padTo(line, inner), s(" │", { c: C.border })];

  return [
    L(s(`╭${"─".repeat(cols - 5)}`, { c: C.border }), s(" × ", { d: true }), s("╮", { c: C.border })),
    row([rule]),
    ...body.map(row),
    L(s(`╰${"─".repeat(cols - 2)}╯`, { c: C.border })),
  ];
}

type Pressed = "model" | "sessions" | "ctx" | "files" | "prs" | "";
const SEP_SPAN = s(" · ", { d: true });

function statusRows(pressed: Pressed, model = "Opus 5.5", effort = "high"): Line[] {
  const item = (key: Pressed, text: string, style: Style = {}) => (pressed === key ? button(text, true) : s(text, style));
  const modelItem = pressed === "model" ? [button(`${model} · ${effort}`, true)] : [s(model, { b: true }), SEP_SPAN, s(effort)];
  return [
    L(s("  "), ...modelItem, SEP_SPAN, item("sessions", "▶ 1 · ? 2 · ✓ 3")),
    L(s("  "), item("files", "Files 3 ›", { c: C.blue }), s("  "), item("prs", "PRs 1 ›", { c: C.blue })),
    L(s("  "), item("ctx", "ctx 38%"), SEP_SPAN, s("session "), s("54%", { c: C.yellow }), SEP_SPAN, s("week "), s("83%", { c: C.red }), SEP_SPAN, s("$4.27")),
    L(s("  "), s("⏵⏵ auto mode on", { c: C.accent })),
  ];
}

function screen(chat: Line[], popup: Line[], cols: number, rows: number, pressed: Pressed, model?: string, effort?: string): Line[] {
  const top = [...chat, ...popup];
  return [...top, ...Array(Math.max(0, rows - top.length)).fill(blank), ...promptBox(cols), ...statusRows(pressed, model, effort)];
}

function runDemo(): Demo {
  const cols = 92;
  const head: Line[] = [
    user("why does the auth test fail on my machine?"),
    blank,
    claude("Run the suite and look at the first failure:"),
    blank,
    indent(s("make test", { c: C.code })),
    blank,
  ];
  const buttons = (pressed: boolean) => indent(button("▶ Run"), gap, button("▶ Run → Claude", pressed), gap, button("⧉ Copy"));
  const output = [
    indent(s("FAIL src/auth.test.ts > signs in with a saved key", { c: C.red })),
    indent(s("  expected 200, received 401", { c: C.red })),
    indent(s("Tests  1 failed | 23 passed", { c: C.red })),
  ];
  const after = indent(s("✗", { c: C.red }), s(" Run again"), gap, s("✓ Sent to Claude", { c: C.green }), gap, button("⧉ Copy"));
  const sent: Line[] = [
    blank,
    L(s("> ", { c: C.dim }), s("activity-pane: ", { c: C.accent }), s("I ran this command from your reply (exit 2):", { d: true })),
    L(s("  make test · 3 lines of output", { d: true })),
    blank,
    claude("The key in .env.test expired, so sign-in returns 401. I will point the"),
    indent(s("test at the fixture key instead.")),
  ];
  const frame = (lines: Line[], ms: number): Frame => ({ lines: [...lines, ...Array(16 - lines.length).fill(blank), ...promptBox(cols)], ms });

  return {
    name: "activity-pane-run",
    title: "activity-pane · Run → Claude",
    cols,
    rows: 19,
    frames: [
      frame([...head, buttons(false)], 1800),
      frame([...head, buttons(true)], 700),
      frame([...head, indent(button("… Run again"), gap, button("⧉ Copy")), indent(s("running…", { d: true }))], 1000),
      frame([...head, after, ...output], 1200),
      frame([...head, after, ...output, ...sent], 4200),
    ],
  };
}

function filesDemo(): Demo {
  const cols = 92;
  const rows = 16;
  const chat: Line[] = [claude("Fixed the redirect and opened the PR:"), indent(s("https://github.com/acme/app/pull/42", { c: C.blue, u: true })), blank];
  const inner = cols - 4;
  const fileRow = (path: string, added: string, removed: string, pressed = false): Line => {
    const counts = [s(added.padStart(4), { c: C.green }), s(" "), s(removed.padEnd(3), { c: C.red }), s(" ›")];
    const left = s(path.padEnd(inner - width(counts) - 2) + "  ", pressed ? { bg: C.press, b: true } : { c: C.blue });
    return [left, ...counts];
  };
  const files = (pressed: boolean): Line[] => [
    fileRow("src/auth.ts", "+12", "-3", pressed),
    fileRow("src/routes.ts", "+4", "-1"),
    fileRow("…/packages/web/src/components/SignInForm.tsx", "+27", "-9"),
  ];
  const diff: Line[] = [
    L(s("‹ Back", { c: C.blue })),
    L(s("src/auth.ts", { b: true }), s("   Edit 1/2", { d: true })),
    L(s("@@ -12,5 +12,5 @@", { c: C.blue })),
    L(s("   const next = params.get('next')", { d: true })),
    L(s("-  return redirect('/')", { c: C.red })),
    L(s("+  return redirect(safePath(next))", { c: C.green })),
  ];
  const copyAt = (line: Line): Line => [...padTo(line, inner - 1), s("⧉", { c: C.blue })];
  const prs: Line[] = [
    [...padTo(L(s("links", { d: true }), s("  "), s("[graphite]", { c: C.accent, b: true }), s("  "), s("github", { c: C.blue })), inner - 10), s("⧉ Copy all", { c: C.blue })],
    copyAt(L(s("#42 fix(auth): keep the next path after sign-in", { c: C.blue }), s(" +43 ", { c: C.green }), s("-13 ", { c: C.red }), s("✔ ", { c: C.green }), s("approved", { c: C.green }))),
    copyAt(L(s("#43 feat(auth): remember the last sign-in method", { c: C.blue }), s(" +88 ", { c: C.green }), s("-2 ", { c: C.red }), s("7/9 ", { c: C.yellow }), s("needs review", { d: true }))),
  ];
  const frame = (popup: Line[], pressed: Pressed, ms: number): Frame => ({ lines: screen(chat, popup, cols, rows, pressed), ms });

  return {
    name: "activity-pane-files",
    title: "activity-pane · Files and PRs panes",
    cols,
    rows: rows + 7,
    frames: [
      frame([], "", 1400),
      frame([], "files", 500),
      frame(pane("Files", files(false), cols), "", 1800),
      frame(pane("Files", files(true), cols), "", 500),
      frame(pane("Files", diff, cols), "", 2200),
      frame(pane("Files", diff, cols), "prs", 500),
      frame(pane("PRs", prs, cols), "", 3200),
    ],
  };
}

function sessionsDemo(): Demo {
  const cols = 92;
  const rows = 14;
  const chat: Line[] = [claude("Pushed the fix. CI is green and the PR is ready.", "result"), blank];
  const inner = cols - 4;
  const actions = 9;
  const nameRoom = inner - 3 - 5 - actions;
  const row = (name: string, age: string, right: Line): Line => [s(`  ${name.padEnd(nameRoom)} `), s(`${age.padStart(4)} `, { d: true }), ...padTo([], actions - width(right)), ...right];
  const tools = (confirming = false): Line => [s("⧉", { c: C.blue }), s(" "), s(confirming ? "✗ stop?" : "✗", { c: C.red, b: confirming })];
  const group = (icon: string, color: string, title: string, n: number, fold = ""): Line => [s(icon, { c: color, b: true }), s(" "), s(title, { b: true }), s(` ${n}${fold}`, { d: true })];
  const list = (stopped: boolean, confirming = false): Line[] => [
    group("?", C.yellow, "Waiting for you", stopped ? 1 : 2),
    ...(stopped ? [] : [row("review · pr 41 comments", "2h", tools(confirming))]),
    row("meeting · prep notes for team sync", "5h", tools()),
    group("▶", C.green, "Working", 1),
    row("code · fix the login redirect", "12m", [s("this one", { d: true })]),
    group("✓", C.green, "Done", 3, " ›"),
  ];
  const frame = (popup: Line[], pressed: Pressed, ms: number, note?: Line): Frame => ({ lines: screen([...chat, ...(note ? [note] : [])], popup, cols, rows, pressed), ms });

  return {
    name: "activity-pane-sessions",
    title: "activity-pane · Sessions pane",
    cols,
    rows: rows + 7,
    frames: [
      frame([], "", 1400),
      frame([], "sessions", 500),
      frame(pane("Sessions", list(false), cols), "", 2400),
      frame(pane("Sessions", list(false, true), cols), "", 1200),
      frame(pane("Sessions", list(true), cols), "", 3000, L(s("Stopped 3f2a91c0", { d: true }))),
    ],
  };
}

const CONTEXT_ROWS: [string, number, string, "used" | "free" | "buffer"][] = [
  ["System prompt", 5.7, C.dim, "used"],
  ["System tools", 18, C.dim, "used"],
  ["Memory files", 3.9, C.accent, "used"],
  ["Skills", 9.9, C.yellow, "used"],
  ["Messages", 38.4, C.code, "used"],
  ["Free space", 91.1, C.dim, "free"],
  ["Autocompact buffer", 33, C.dim, "buffer"],
];

function contextBody(): Line[] {
  const total = 200;
  const squares: Span[] = [];
  for (const [, tokens, color, kind] of CONTEXT_ROWS) {
    const exact = (tokens / total) * 100;
    const n = Math.max(1, Math.round(exact));
    for (let i = 0; i < n && squares.length < 100; i++) {
      const glyph = kind === "free" ? "⛶" : kind === "buffer" ? "⛝" : i === n - 1 && exact - Math.floor(exact) > 0 && exact - Math.floor(exact) < 0.7 ? "⛀" : "⛁";
      squares.push(s(`${glyph} `, { c: color }));
    }
  }
  while (squares.length < 100) squares.splice(squares.length - 7, 0, s("⛶ ", { c: C.dim }));
  const legend = CONTEXT_ROWS.map(([name, tokens, color, kind]): Line => [
    s(`${kind === "free" ? "⛶" : kind === "buffer" ? "⛝" : "⛁"} `, { c: color }),
    s(`${name}: ${tokens}k tokens (${((tokens / total) * 100).toFixed(1)}%)`),
  ]);
  return [blank, ...Array.from({ length: 10 }, (_, r) => [...squares.slice(r * 10, r * 10 + 10), s("  "), ...(legend[r] ?? [])])];
}

function popupsDemo(): Demo {
  const cols = 92;
  const rows = 17;
  const chat: Line[] = [claude("Which test runner should the new package use?", "question"), blank];
  const choices = (kind: string, options: string[], current: string, pressed = ""): Line => [
    s(kind.padEnd(6), { d: true }),
    ...options.flatMap(one => [s("  "), one === pressed ? button(one, true) : one === current ? s(`[${one}]`, { c: C.accent, b: true }) : s(one, { c: C.blue })]),
  ];
  const models = ["opus", "sonnet", "haiku", "fable"];
  const efforts = ["low", "medium", "high", "xhigh"];
  const popup = (model: string, effort: string, pressed = "") => pane("Model", [choices("model", models, model, pressed), choices("effort", efforts, effort, pressed)], cols);
  const frame = (lines: Line[], pressed: Pressed, ms: number, model?: string, effort?: string): Frame => ({ lines: screen(chat, lines, cols, rows, pressed, model, effort), ms });

  return {
    name: "activity-pane-popups",
    title: "activity-pane · Model and Context popups",
    cols,
    rows: rows + 7,
    frames: [
      frame([], "", 1200),
      frame([], "model", 500),
      frame(popup("opus", "high"), "", 1400),
      frame(popup("opus", "high", "sonnet"), "", 500),
      frame(popup("sonnet", "high"), "", 900, "Sonnet 5.5"),
      frame(popup("sonnet", "high", "xhigh"), "", 500, "Sonnet 5.5"),
      frame(popup("sonnet", "xhigh"), "", 1400, "Sonnet 5.5", "xhigh"),
      frame([], "ctx", 600, "Sonnet 5.5", "xhigh"),
      frame(pane("Context", contextBody(), cols, "Sonnet 5.5 · 109k/200k tokens (55%)"), "", 4200, "Sonnet 5.5", "xhigh"),
    ],
  };
}

function repliesDemo(): Demo {
  const cols = 80;
  const lines: Line[] = [
    user("add rate limiting to the sign-in route"),
    blank,
    claude("I'll read the route and the middleware it already uses."),
    blank,
    claude("Should the limit be per IP or per account?", "question"),
    blank,
    user("per account"),
    blank,
    claude("Added a per-account limit of 5 tries a minute, with a test.", "result"),
    indent(s("result: sign-in is limited per account; 24 tests pass", { d: true })),
  ];
  return { name: "activity-pane-replies", title: "activity-pane · reply icons", cols, rows: lines.length, frames: [{ lines, ms: 1000 }] };
}

async function statuslineDemo(): Promise<Demo> {
  const cols = 80;
  const files = "Files 3 ›";
  const prs = "PRs 1 ›";
  const [first = blank, , ...rest] = (await statusLines(cols, files.length + 2 + prs.length)).map(line => [s("  "), ...line]);
  const buttons = L(s("  "), s(files, { c: C.blue }), s("  "), s(prs, { c: C.blue }));
  const mode = L(s("  "), s("⏵⏵ auto mode on", { c: C.accent }));
  const chat: Line[] = [claude("Done. The tests pass and the PR is up.", "result"), blank];
  const lines = [first, buttons, ...rest, mode];

  return {
    name: "statusline",
    title: "statusline · the lower bar",
    cols,
    rows: chat.length + 3 + lines.length,
    frames: [{ lines: [...chat, ...promptBox(cols), ...lines], ms: 1000 }],
  };
}

function jobsDemo(): Demo {
  const cols = 80;
  const header = [L(s("Background jobs", { b: true })), blank];
  const row = (state: string, name: Line, color: string): Line => [s(` ${state.padEnd(9)}`, { c: color }), ...name];
  const tag = (value: string) => s(`${value} · `, { c: C.accent, b: true });
  const plain = (text: string) => s(text);
  const pending = (text: string) => s(text, { d: true });
  const frame = (rows: Line[], note: string, ms: number): Frame => ({ lines: [...header, ...rows, blank, L(s(note, { d: true }))], ms });
  const done = row("done", [tag("review"), plain("pr app 101 context lookup")], C.green);
  const meeting = row("waiting", [tag("meeting"), plain("prep notes for team sync")], C.yellow);

  return {
    name: "job-tags",
    title: "job-tags · categories on background jobs",
    cols,
    rows: 8,
    frames: [
      frame([done, meeting, row("working", [pending("fix the login redirect after sso")], C.blue)], "a new job starts with its first prompt as its name", 1800),
      frame([done, meeting, row("working", [tag("code"), plain("fix the login redirect after sso")], C.blue)], "haiku picks a category from the first prompt", 2200),
      frame([done, meeting, row("working", [tag("code"), pending("/clear")], C.blue)], "/clear resets the tag and the name", 1400),
      frame([done, meeting, row("working", [tag("data"), plain("weekly signups by country")], C.blue)], "the next prompt sets a new category and a new name", 3000),
    ],
  };
}

const out = import.meta.dir;
const preview = process.argv.includes("--frames") ? process.argv[process.argv.indexOf("--frames") + 1] : undefined;
for (const demo of [runDemo(), filesDemo(), sessionsDemo(), popupsDemo(), repliesDemo(), await statuslineDemo(), jobsDemo()]) {
  writeFileSync(join(out, `${demo.name}.svg`), animated(demo));
  if (preview) {
    mkdirSync(preview, { recursive: true });
    demo.frames.forEach((frame, i) => writeFileSync(join(preview, `${demo.name}-${i}.svg`), chrome(demo, drawFrame(frame))));
  }
  console.log(`${demo.name}.svg  ${demo.frames.length} frame(s)`);
}
