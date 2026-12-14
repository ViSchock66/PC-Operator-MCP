---
name: workspace-operator-guide
description: Master operational guide for PC-Operator-MCP on Windows 11 — workspace-scoped file tools, full-user PowerShell commands, multimodal PDF/Office/image reading, batch reads, parallel isolated sessions, persistent consoles, opt-in cross-model handoff, and optional Antigravity Operator federation.
---

# PC-Operator-MCP — Operational Guide

Use this guide whenever working through `PC-Operator-MCP` on Windows 11.

## 1. Workspace & File Operations (Built-in Tools)
- Start with `workspace_info` (or `list_dir` / `find_files`) to inspect `activeWorkspace`, enabled permissions, and Git status.
- **Paths:** All workspace tools accept paths **relative** to `activeWorkspace`. When an optional `operator_*` tool needs a local path (such as `upload_file` or a screenshot target), construct the absolute path from `activeWorkspace`.
- **Smart Multimodal Reading (`read_file`):**
  - Reads code/text paginated by line range (`startLine`, `endLine`).
  - Returns **inline images** (`png`, `jpg`, `webp`, `gif`), **Office documents** (`docx`, `xlsx`, `pptx`), and **PDFs**.
  - To visually inspect PDF layout, margins, or typography, call `read_file({ path, renderPages: true, pages: "1-2" })`. This renders pages directly in Windows without opening a browser.
- **Fast Navigation & Batch Reading (`file_outline`, `read_files`):** Use `file_outline` to inspect functions/classes/headings with line numbers before reading large files, and `read_files` (supporting `items: [{ path, startLine, endLine }]` or `"path:start-end"`) to fetch up to 10 files/ranges in a single round-trip.
- **Tool Selection, Editing & Shell:** Choose whichever tool is fastest and cleanest for the task: `apply_edits` for atomic multi-hunk/multi-file edits (with optional `verifyCommand` in the same turn), `edit_file` for a single patch, `write_file` for full writes, `git_harness` for Git inspection, or `run_command` for hidden PowerShell scripts/builds/tests (starts in `activeWorkspace`, runs with the current Windows user's full permissions; `protectSensitiveFiles` only covers file tools).
- **Parallel Isolated Sessions:** Each connected model/client maintains its own `activeWorkspace` override (`select_workspace` only affects the calling session).

## 2. Opt-in Cross-Model Handoff (`handoff_*`)
- **Strict Pull-Only Rule:** Never invoke `handoff_resume`, `handoff_list`, or `handoff_save` proactively in normal chats.
- Call `handoff_resume(...)` **only** when the user explicitly asks to continue work from another chat/model or pastes a handoff prompt. It returns the checkpoint, live trail, running processes, and Git snapshot (`branch`, `head`, `recentCommits`, `diffStat`, including nested repos referenced in `relevantFiles`). If it returns `needsSelection: true`, ask the user which project to resume instead of guessing.
- Call `handoff_save(...)` **only** when the user explicitly asks to create a checkpoint before switching models. Populate `title`, `summary`, `currentGoal`, `completedSteps`, `pendingTasks`, `relevantFiles`, and `notes` (including constraints / what NOT to touch).
- **Mandatory Ready-to-Paste Prompt After `handoff_save`:** Never reply with only the bare `hoff_...` ID. Always give the user a copy-pasteable prompt block (using the `suggestedPrompt` returned by `handoff_save`, or including `handoff_resume({ id })`, exact workspace path, concrete next goal, and key files) so the next model/runtime starts fully aligned in one message.

## 3. Persistent Daemons & Interactive Consoles (`process_*`)
- Requires enabling **Full Control Mode** in the local `/admin` panel (with optional TTL auto-shutoff).
- Use `process_start` for dev servers, long builds, or interactive CLIs that exceed `run_command` timeouts; read logs via `process_read`, send stdin via `process_send`, list via `process_list`, and cleanly terminate the process tree via `process_stop`.

## 4. Optional Federated Tools (`operator_*`)
If the optional **Antigravity Operator** bridge is enabled in `/admin`, load the matching skill (`chrome-operator`, `firefox-operator`, or `desktop-operator`) via `use_skill` before automating browsers or Windows desktop apps.
