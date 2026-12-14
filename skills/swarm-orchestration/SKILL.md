---
name: swarm-orchestration
description: Map-Reduce routing playbook for delegating bounded file, code, and browser (Operator) tasks to BYOK subagents (DeepSeek, NVIDIA NIM, Ollama) via PC-Operator-MCP.
---

# Swarm Orchestration (`PC-Operator-MCP`)

## Core Constraints
- **Flat Map-Reduce:** the main model is the sole coordinator. Dispatch bounded leaf workers via `subagent_run` / `subagent_run_parallel` (max 8 concurrent); never nest coordinators.
- **Sync vs Async:** use `async: true` for browser automation (`code_with_operator`), large/multi-file codebases (>50 KB), or batches expected to exceed ~45 s (poll with `task_get` / `task_list`). Fast bounded text/read batches (<30 s) can run with `async: false`.
- **Minimum Toolset:** `readonly` for audits/research/tracing; `code` only for file edits or builds/tests (workers have `file_outline`, `read_files` with line ranges, and atomic `apply_edits`); `code_with_operator` only when browser control is needed (workers must close tabs they open).

## Provider Routing (check `subagent_list_providers` first)

| Workload | Profile / Model | Key Params |
| :--- | :--- | :--- |
| **Docs, triage, CVs, Operator web** | `DeepSeek Fast` (`deepseek-flash` / `DeepSeek-V4.1-Flash-1017`) | `temperature: 0.1`, `disableThinking: true`, `maxSteps: 20`, `compactHistory: true` |
| **Complex C++/systems debugging** | `DeepSeek Code` (`deepseek-flash` / `DeepSeek-V4.1-Flash-1017`) | `temperature: 0.2`, `disableThinking: false`, `maxSteps: 20`, `compactHistory: false` |
| **Mechanical scans & free parallel sweeps** | `NVIDIA NIM` (`nvidia/nemotron-3.5-super-vl-120b-a12b`) | `temperature: 0.1–0.2`, `disableThinking: true`, `maxSteps: 10–20` (see `nim-swarm`) |
| **Offline / private local text** | `Ollama` / `LM Studio` | `temperature: 0.1–0.2`, `maxSteps: 15` |

## Worker Task Spec
Give each leaf worker: (1) scope (`readonly` or exact editable files), (2) explicit relative paths/ranges or URLs, (3) required citations (`file:line` or URL), and (4) strict output cap (e.g. max 5 bullets, no preamble).