#!/usr/bin/env bun

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";

import { sessionCounts } from "./session-counts.ts";

type Window = { used_percentage?: number; resets_at?: number };
type CalendarPart = { text: string; url: string | null };
type Footer = { calendar?: CalendarPart[]; buttonWidth?: number; at?: number };
type Row = { top: number; col: number; keys: string[]; text?: string };
type Input = {
  session_id?: string;
  model?: { display_name?: string };
  effort?: { level?: string };
  cost?: { total_cost_usd?: number };
  context_window?: { used_percentage?: number | null };
  rate_limits?: { five_hour?: Window; seven_day?: Window };
};

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";
const SEP = `${DIM} · ${RESET}`;
const SESSION_ICON: Record<string, string> = { running: "▶", waiting: "⏸", shell: "$" };
const AGENT_ICON: Record<string, string> = { working: "▶", blocked: "?", done: "✓" };
const AGENTS_FRESH_MS = 3 * 60_000;

function color(pct: number): string {
  if (pct >= 80) return "\x1b[31m";
  if (pct >= 50) return "\x1b[33m";
  return "\x1b[32m";
}

function resetLabel(epochSeconds: number | undefined, withDay: boolean): string {
  if (!epochSeconds) return "";
  const d = new Date(epochSeconds * 1000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = d.toLocaleDateString("en-GB", { weekday: "short" });
  return `${DIM} ↻${withDay ? `${day} ` : ""}${time}${RESET}`;
}

function usage(label: string, w: Window | undefined, withDay: boolean): string {
  if (w?.used_percentage == null) return `${label} ${DIM}–${RESET}`;
  const pct = Math.round(w.used_percentage);
  return `${label} ${color(pct)}${pct}%${RESET}${resetLabel(w.resets_at, withDay)}`;
}

const FOOTER_MAX_AGE_MS = 15 * 60_000;

function readFooter(dir: string, sessionId: string | undefined, maxAgeMs = FOOTER_MAX_AGE_MS): Footer {
  if (!sessionId) return {};
  try {
    const footer: Footer = JSON.parse(readFileSync(join(homedir(), ".claude", "cache", dir, `${sessionId}.json`), "utf8"));
    return Date.now() - (footer.at ?? 0) < maxAgeMs ? footer : {};
  } catch {
    return {};
  }
}

const input: Input = JSON.parse((await Bun.stdin.text()) || "{}");
const footer = readFooter("activity-footer", input.session_id);
const modelName = input.model?.display_name ?? "?";
const effortText = input.effort?.level ?? "no effort";
const sessions = sessionIcons();
const model = [`\x1b[1m${modelName}\x1b[0m`, input.effort?.level ?? `${DIM}${effortText}${RESET}`, ...sessions];

function ponytailLevel(): string {
  try {
    const level = readFileSync(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), ".ponytail-active"), "utf8").trim();
    return ["off", "lite", "full", "ultra"].includes(level) ? level : "off";
  } catch {
    return "off";
  }
}

function agentCounts(): Map<string, number> | null {
  try {
    const { at, agents } = JSON.parse(readFileSync(join(homedir(), ".claude", "cache", "agents.json"), "utf8"));
    if (!Array.isArray(agents) || Date.now() - at > AGENTS_FRESH_MS) return null;
    const counts = new Map<string, number>(Object.keys(AGENT_ICON).map(state => [state, 0]));
    for (const one of agents) if (counts.has(one.state)) counts.set(one.state, counts.get(one.state)! + 1);
    return counts;
  } catch {
    return null;
  }
}

function sessionIcons(): string[] {
  const agents = agentCounts();
  const icons = agents ? AGENT_ICON : SESSION_ICON;
  return [...(agents ?? sessionCounts())]
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${icons[label] ?? label} ${n}`);
}

function usageLine(): string {
  const parts: string[] = [];
  const ctx = input.context_window?.used_percentage;
  if (ctx != null) parts.push(`ctx ${color(ctx)}${Math.round(ctx)}%${RESET}`);
  parts.push(usage("session", input.rate_limits?.five_hour, false));
  parts.push(usage("week", input.rate_limits?.seven_day, true));
  if (input.cost?.total_cost_usd != null) parts.push(`$${input.cost.total_cost_usd.toFixed(2)}`);
  return parts.join(SEP);
}

const link = ({ text, url }: CalendarPart) => (url ? `\x1b]8;;${url}\x07${text}\x1b]8;;\x07` : text);

function width(line: string): number {
  return [...line.replace(ESCAPES, "")].length;
}

function calendarLine(parts: CalendarPart[], max: number): string {
  for (let shown = parts.length; shown > 1; shown--) {
    const more = parts.length - shown;
    const line = [...parts.slice(0, shown).map(link), ...(more > 0 ? [`${DIM}+${more}${RESET}`] : [])].join(SEP);
    if (width(line) <= max) return line;
  }
  const more = parts.length - 1;
  const tail = more > 0 ? `${SEP}${DIM}+${more}${RESET}` : "";
  return fit(link(parts[0]!), max - width(tail)) + tail;
}

const ESCAPE = /^(\x1b\[[0-9;]*m|\x1b\]8;;[^\x07]*\x07)/;
const ESCAPES = /\x1b\[[0-9;]*m|\x1b\]8;;[^\x07]*\x07/g;
const LINK_OPEN = /^\x1b\]8;;[^\x07]+\x07$/;

function fit(line: string, max: number): string {
  let out = "";
  let shown = 0;
  let inLink = false;
  let rest = line;
  while (rest.length > 0) {
    const escape = ESCAPE.exec(rest)?.[0];
    if (escape) {
      out += escape;
      inLink = escape.startsWith("\x1b]8") ? LINK_OPEN.test(escape) : inLink;
      rest = rest.slice(escape.length);
      continue;
    }
    const char = String.fromCodePoint(rest.codePointAt(0)!);
    rest = rest.slice(char.length);
    if (shown === max - 1 && rest.replace(ESCAPES, "").length > 0) {
      return out + "…" + (inLink ? "\x1b]8;;\x07" : "") + RESET;
    }
    out += char;
    shown++;
  }
  return out;
}

const columns = Number(process.env.COLUMNS);
const RIGHT_RESERVE = 3;
const room = Number.isFinite(columns) && columns > 0 ? columns - 4 - RIGHT_RESERVE : Infinity;

const SPLIT = "⧉ Split screen".length;
const hasCompass = existsSync(join(homedir(), ".claude", "cache", "session-compass-footer"));
const compass = hasCompass ? (readFooter("session-compass-footer", input.session_id, Infinity).buttonWidth ?? "◎ Compass ›".length) : 0;
const files = readFooter("activity-footer", input.session_id, Infinity).buttonWidth ?? "Files ›  PRs ›".length;
const ponytail = "● ".length + ponytailLevel().length;
const BUTTONS = [...(hasCompass ? ["session-compass"] : []), "activity", "ponytail", "split-screen"];
const BLANK = "⠀";

const lines = [model.join(SEP), BLANK, usageLine()];
if (Array.isArray(footer.calendar) && footer.calendar.length > 0) lines.push(calendarLine(footer.calendar, room));
const out = room > 10 && room !== Infinity ? lines.map(line => fit(line, room)) : lines;

// The calendar line opens the Calendar popup; with join links on it only its icon does, so the links stay clickable.
function calendarItem(line: string): string {
  const parts = Array.isArray(footer.calendar) ? footer.calendar : [];
  const plain = line.replace(ESCAPES, "");
  if (parts.length === 0 || plain === "") return "";
  return parts.every(part => !part.url) ? plain : ([...plain][0] ?? "");
}

function clickable(line: string, top: number, parts: [string, string][]): Row[] {
  const plain = line.replace(ESCAPES, "");
  const rows: Row[] = [];
  let from = 0;
  for (const [key, text] of parts) {
    const at = text ? plain.indexOf(text, from) : -1;
    if (at < 0) continue;
    rows.push({ top, col: [...plain.slice(0, at)].length, keys: [key], text });
    from = at + text.length;
  }
  return rows;
}

function writeLayout(out: string[]): void {
  if (!input.session_id) return;
  const widths = { "session-compass": compass, activity: files, ponytail, "split-screen": SPLIT };
  const ctx = input.context_window?.used_percentage;
  const rows: Row[] = [
    { top: 1, col: 0, keys: BUTTONS },
    ...clickable(out[0] ?? "", 0, [["model", `${modelName} · ${effortText}`], ["sessions", sessions.join(" · ")]]),
    ...clickable(out[2] ?? "", 2, [["ctx", ctx != null ? `ctx ${Math.round(ctx)}%` : ""]]),
    ...clickable(out[3] ?? "", 3, [["calendar", calendarItem(out[3] ?? "")]]),
  ];
  try {
    const dir = join(homedir(), ".claude", "cache", "footer-layout");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${input.session_id}.json`), JSON.stringify({ rows, widths, at: Date.now() }));
  } catch {
    return;
  }
}

writeLayout(out);
console.log(out.join("\n"));
