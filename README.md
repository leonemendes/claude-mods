# claude-mods

Mods for Claude Code in the terminal.

| Mod | What it does |
| --- | --- |
| `activity-pane` | `Files ›` and `PRs ›` buttons under the status line: the files changed with their added and removed lines and a diff for each, and the PRs of the session with their checks and review. The status line's model and effort, session counts and `ctx` open small popups: pick a model and an effort, see your background sessions and stop one, or see the context window as `/context` draws it. One popup at a time, each with a centered title; Esc closes it. Each reply starts with an icon: `▸` progress, `?` a question for you, `✓` a result, `✗` a failure. In replies: `▶ Run` under each bash block, `▶ Run → Claude` to run it and send the output to the model, Mermaid drawn as ASCII, tables redrawn to fit, a copy button under each quoted draft (copied without the `>` marks), and copy buttons. A footer file for the status line with today's meetings (Google Calendar connector). |
| `statusline` | A status line script for the lower bar, see [Status line](#status-line). |
| `job-tags` | Puts a category (code, review, data, meeting, research, general) before each background job's name, from its first prompt, and names the job again after `/clear`. |
| `session-compass` | Keeps the session's objective and progress in view: a band above the prompt, a `◎ Compass ›` button under the status line, a pane with the steps you can tick by hand, and a `/compass` card. By [Tony Wu](https://github.com/tonywu71), see [Credits](#credits). |

## Demos

### activity-pane: Run → Claude

`▶ Run → Claude` runs the block and sends the output to the model, which then replies to it.

![activity-pane: Run → Claude runs make test, shows the failure, and Claude answers](demos/activity-pane-run.svg)

### activity-pane: Files and PRs

`Files 3 ›` opens the files changed in the session, with added and removed lines in one column at the right; a long path keeps its file name and drops leading folders as `…/`. A file opens its diff. `PRs 1 ›` opens the PRs of the session with their lines, checks (`✔`, `7/9` running, `✗` failing) and review, colored by status. A PR opens its page and `⧉` copies its link, `⧉ Copy all` every link, one per line; the `links` switch picks Graphite or GitHub for both and is kept for the next sessions.

![activity-pane: the Files button opens the changed files with line counts, then a diff, then the PRs pane with checks and review](demos/activity-pane-files.svg)

### activity-pane: Sessions

The session counts on the status line (`▶` working, `?` waiting for you, `✓` done) open the Sessions pane, from `claude agents --json`. Each session shows when it was last active (from its job file) and when it was opened. `⧉` copies `claude attach <id>`, `✗` stops the session's process after a `✗ stop?` confirm; the conversation is kept. Your own session is marked `this one`.

![activity-pane: the session counts open the Sessions pane, and ✗ stops a waiting session](demos/activity-pane-sessions.svg)

### activity-pane: Model and Context

The model and effort on the status line are one button. It opens a popup with a row for each: a pick runs `/model` or `/effort` and the popup stays open, so you can set both. `ctx` opens the context window as `/context` draws it: its squares, and a line per category with tokens and share. The calendar line opens a Calendar popup with the coming events by day; an event folds open to its location and description, and `join ›` opens its meeting link. Each popup has a centered title line.

![activity-pane: the model popup switches to sonnet and xhigh, then ctx shows the context grid](demos/activity-pane-popups.svg)

### activity-pane: reply icons

![activity-pane: replies start with ▸ for progress, ? for a question and ✓ for a result](demos/activity-pane-replies.svg)

### statusline

Model, effort and sessions; the `Files ›` and `PRs ›` buttons on their own line; usage with reset times and cost; today's meetings as links. Drawn by `statusline/statusline.ts` from sample data.

![statusline: the model line, the Files and PRs buttons, usage and meetings under the prompt](demos/statusline.svg)

### job-tags

![job-tags: a background job gets a category before its name, and a new one after /clear](demos/job-tags.svg)

The demos are drawn from sample data by `bun demos/build.ts`.

## Install

At the prompt of a terminal session:

```
/plugin install activity-pane --marketplace leonemendes/claude-mods
```

```
/plugin install job-tags --marketplace leonemendes/claude-mods
```

```
/plugin install session-compass --marketplace leonemendes/claude-mods
```

From a shell:

```bash
claude plugin install activity-pane --marketplace leonemendes/claude-mods
```

```bash
claude plugin install job-tags --marketplace leonemendes/claude-mods
```

```bash
claude plugin install session-compass --marketplace leonemendes/claude-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `leonemendes/claude-mods`, then Add plugin.

## Status line

`statusline/statusline.ts` draws the lower bar in up to four lines: the model, effort and your sessions; a line left empty for the mods' buttons (`Files ›`, `PRs ›`); context, session and week usage with reset times, and cost; and today's meetings with join links, from the footer file `activity-pane` writes. The sessions read `▶` working, `?` waiting for you and `✓` done from the `claude agents --json` list `activity-pane` keeps in `~/.claude/cache/agents.json`; without a fresh one they fall back to `▶` running and `⏸` waiting processes, and a count of 0 is left out. It writes where each item sits to `~/.claude/cache/footer-layout/<session>.json`, so `activity-pane` puts its buttons on their line and makes the model, effort, sessions and `ctx` clickable over their own text. A line that is too long is cut from the end with `…`, so the cost goes before the reset times, and the meetings show whole with `+N` for the rest. It needs [bun](https://bun.sh).

Copy the folder to your Claude config:

```bash
git clone https://github.com/leonemendes/claude-mods.git /tmp/claude-mods && cp /tmp/claude-mods/statusline/*.ts ~/.claude/
```

Then add this to `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "$HOME/.claude/statusline.ts" }
```

## Develop

```bash
claude plugin validate activity-pane
```

```bash
claude plugin test activity-pane
```

## Credits

`session-compass` is [Tony Wu](https://github.com/tonywu71)'s [session-compass](https://github.com/tonywu71/session-compass), MIT licensed. This copy keeps his license and his commits (brought in with `git subtree`, so `git log -- session-compass` shows them under his name) and adds the changes listed from 0.2.0 in [its changelog](session-compass/CHANGELOG.md): the footer button, steps you can tick by hand, hover, and giving way to other mods' panes. For his original, the docs site and the demo, see [his repository](https://github.com/tonywu71/session-compass).
