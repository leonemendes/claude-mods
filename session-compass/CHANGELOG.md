# Changelog

All notable changes to Session Compass are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

Versions 0.1.0 and earlier are [Tony Wu's original](https://github.com/tonywu71/session-compass). This copy in claude-mods adds the changes from 0.2.0 on.

## [0.3.0] - 2026-11-30

### Removed

- The band above the prompt. The footer button and the pane show the same step, progress and questions, and a collapsed band left a "plugin panel hidden" line above the prompt.

## [0.2.0] - 2026-11-29

### Added

- A `◎ Compass 1/3 ›` button under the status line, beside the other mods' buttons, placed from the footer layout the status line writes. A click opens or closes the compass pane.
- A footer file, `~/.claude/cache/session-compass-footer/<session>.json`, that tells the status line how wide the button is.
- A STEPS list in the pane with a checkbox per step: a step ticked by hand stays done through the next summary, and the summary is told about it. Pressing it again unticks it; `/clear` drops the ticks.
- Buttons turn blue and bold under the pointer.

### Changed

- `/compass pane` opens the pane at full size, like the button.
- The pane closes when another mod opens a pane, so the two replace each other instead of sharing tabs.
- The done fold is now the STEPS list.

## [0.1.0] - 2026-11-01

First public release.

### Added

- A band above the prompt that shows the current step, the progress and the number of open questions.
- A side pane, opened with `/compass pane`, that shows the objective, the current step, the next step and the open questions, with folds for finished steps, decisions and parked tasks.
- A `/compass` card that prints the current step, the next step and the open questions in the transcript, without a model call. Each card keeps the summary from the turn it was printed.
- `/compass refresh`, which writes a new summary right away.
- One summary request per finished turn, run over the session's prompt cache, with at most one request running at a time.
- A docs site with an overview and a page that explains how the mod works.

[0.1.0]: https://github.com/tonywu71/session-compass/releases/tag/session-compass--v0.1.0
