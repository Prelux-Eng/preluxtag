---
name: equipe-prelux
description: Coordenar análise, implementação, revisão independente e conferência visual de mudanças no PRELUX, com limites de paralelismo e contexto.
---

# Equipe PRELUX

Use this workflow for substantial PRELUX changes. For a small, isolated change, work directly and use only the validation that matters.

## 1. Define the task

Read `AGENTS.md`, `README.md`, and the relevant architecture notes. Inspect the current Git status and identify the workspace branch. Convert the request into a short acceptance checklist. Ask a focused question only when a product decision blocks implementation.

## 2. Investigate in parallel

Ask `prelux-analista` to trace the current entry point, data flow, callers, and compatibility constraints. Limit Antigravity subagents to two active workers. Give each one the same task statement and only the paths needed for its work.

Combine the findings into an implementation brief containing scope, affected paths, existing contracts, acceptance criteria, and the smallest validation command. The brief should fit in 200 words. Hand it to Codex in the VS Code Codex panel and assign Codex the implementation. Codex is the sole writer in the main workspace for that task.

## 3. Implement and inspect

Codex makes the smallest complete change that satisfies the acceptance checklist, preserves existing production data and APIs, and runs the relevant validation. Antigravity stays read-only during this phase. For user interface changes, ask the Antigravity browser agent to check the local flow at desktop and mobile sizes after Codex finishes.

## 4. Review independently

After the diff is ready, start the VS Code task `Equipe PRELUX: revisão cruzada (Codex + Claude)`. It runs a fresh Codex review with a read-only sandbox and Claude in plan mode at the same time. Bring both reports to the implementation thread and check each finding against the code. Fix confirmed issues, then rerun only the relevant validation and browser checks.

## 5. Control context and usage

Use at most two Antigravity subagents at once and at most the two configured CLI reviewers. Give each agent one question, the affected file paths, and acceptance criteria. Keep handoffs under 200 words. Parallel work uses each provider's quota separately; avoid opening agents for tasks that depend on one another or touch the same files.

## 6. Finish

Report the changed files, the validation completed, the review findings resolved, and any behavior that remains unverified. Stop before commit, push, production database change, or publication unless that action was included in the user's request.
