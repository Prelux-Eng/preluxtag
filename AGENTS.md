# PRELUX agent guidance

## Project context

- Read `README.md` and `docs/ARCHITECTURE.md` before making changes that span layers.
- The browser app, database migrations, Supabase Edge Functions, and publication flow are separate parts of the system. Trace the callers and deployment path before changing a contract.
- Keep production orders, labels, and history intact. Prefer additive database changes and preserve compatibility during migrations.
- Keep `SUPABASE_SERVICE_ROLE_KEY` and other credentials out of source, prompts, terminal output, and generated reports.

## Team PRELUX workflow

- Antigravity coordinates analysis and visual verification. Codex is the implementation owner after receiving the approved task scope and acceptance checklist.
- The implementation owner is the only writer in the main workspace. Any agent assigned to edit in parallel must use an isolated Git worktree.
- Use at most two Antigravity subagents at once. Give each one a bounded question and request a short report with relevant files and evidence.
- Keep Antigravity research and review agents read-only. Run fresh Codex and Claude CLI reviews together with the VS Code task `Equipe PRELUX: revisão cruzada (Codex + Claude)` after implementation.
- The Codex task uses the read-only sandbox. The Claude task uses plan mode. Both should report only specific, actionable findings and their locations.
- Give reviewers the same task scope. The coordinator checks each finding against the current code before changing anything.
- Use the smallest relevant existing validation command after implementation. Report commands that could not run and why.
- Do not commit, push, publish the website, or change the production Supabase project unless the user explicitly includes that action in the task.

## Context and usage

- Do not add Codex, Claude, OpenAI, Anthropic, or other AI tools as commit authors, co-authors, contributors, or generated-by credits in commits and pull requests. Preserve the configured human author identity.

- Parallelize independent research or review, not multiple edits to the same files.
- Send agents only the task, affected paths, acceptance criteria, and necessary constraints. Ask for concise handoffs that fit in 150 words.
- A provider's subscription quota is separate from the other providers. Do not claim a shared token budget. Use no more than two external CLI reviews in parallel and skip them for trivial changes.
