---
name: swarm-orchestration
description: Map-Reduce orchestration playbook for delegating heavy file, code, and browser (Operator) workloads to BYOK subagents (DeepSeek, NVIDIA NIM, Ollama) via PC-Operator-MCP while preserving >90% of the main orchestrator's quota.
---

# Swarm Orchestration Playbook (`PC-Operator-MCP`)

Use this playbook whenever you (Gemini, Claude, ChatGPT, or Antigravity) orchestrate local file, code, or browser tasks through `subagent_run` and `subagent_run_parallel`.

## 1. Strict Map-Reduce Rule

- **You are the sole coordinator.** Break multi-file, multi-URL, or multi-step work into bounded, self-contained leaf tasks (1 file or directory, 1 URL/portal, 1 specific audit).
- **Never nest coordinators.** Do not ask a BYOK subagent to manage or plan other subagents. Dispatch leaf workers directly with `subagent_run_parallel` (up to 8 concurrent jobs), then synthesize their concise summaries yourself.
- **Keep handoffs compact.** Ask every worker for a concise structured output (e.g., 3–5 bullets, exact file:line citations, or a short table) so the orchestrator context stays small.

## 2. Provider & Profile Routing Matrix

Check active providers first with `subagent_list_providers`, then route by task complexity:

| Workload | Recommended Profile | Key Parameters | Why |
| :--- | :--- | :--- | :--- |
| **Document cross-checks, triage, CVs, Operator web sessions** | `DeepSeek Fast` (`deepseek-flash` / `DeepSeek-V4.1-Flash-1017`) | `temperature: 0.1`, `disableThinking: true`, `maxSteps: 20`, `compactHistory: true` | Fast (~20–30s), disciplined tool calling, low token cost, high prefix cache hit. |
| **Complex C++/systems debugging & architecture tracing** | `DeepSeek Code` (`deepseek-flash` / `DeepSeek-V4.1-Flash-1017`) | `temperature: 0.2`, `disableThinking: false`, `maxSteps: 20`, `compactHistory: false` | Enabling thinking lets the model plan searches before reading, cutting redundant reads by ~45% on large codebases. |
| **Simple mechanical scans, flat extraction, free parallel sweeps** | `NVIDIA NIM` (`nvidia/nemotron-3.5-super-vl-120b-a12b`) | `temperature: 0.2–0.3`, `disableThinking: true`, `maxSteps: 20` | Free tier, very fast (~10–15s), best for bounded extraction without deep cross-file prioritization. |
| **Offline / private local tasks** | `Ollama` / `LM Studio` | `temperature: 0.1–0.2`, `maxSteps: 15` | Zero external API traffic for sensitive local text. |

## 3. Mandatory `async: true` Rule (Zero Timeouts)

- **Always set `async: true`** on `subagent_run` and `subagent_run_parallel` whenever a job involves:
  - Browser automation (`toolset: "code_with_operator"`),
  - Large files (>50 KB) or multi-file codebases, or
  - Any parallel batch of 2+ workers.
- Synchronous MCP HTTP clients often time out around ~60s even while the local worker keeps running. With `async: true`, dispatch returns `taskId`(s) in <50 ms; poll results cleanly with `task_get({ id })` or `task_list()`.

## 4. Minimum Toolset & Safety Discipline

- **`toolset: "readonly"`** (default for audits, research, code tracing, and document comparisons): guarantees zero unintended edits.
- **`toolset: "code"`**: use only when the task explicitly requires editing files or running build/test commands.
- **`toolset: "code_with_operator"`**: use only when browser interaction (Chrome/Firefox/Playwright) is required. Always instruct the worker to close any tabs it opens upon completion.

## 5. Prompt Template for Reliable Leaf Workers

Include these 4 elements in every `task` string:
1. **Scope & Mode:** `"Solo lectura"` or exact files/directories allowed to edit.
2. **Exact Inputs:** explicit relative filenames or starting URLs (avoid forcing the worker to wander with `list_dir`/`find_files`).
3. **Verification:** ask for exact `file:line` references, counts, or URLs.
4. **Output Cap:** e.g., `"Devuelve máximo 5 bullets sin preámbulos."`
