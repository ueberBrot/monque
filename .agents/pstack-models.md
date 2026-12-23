# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit the subagent `model` and spawn a general-purpose subagent). Alias entries in a panel list still count toward its fan-out.
# User limits, they override the skills: effort never above high, never fast mode (Codex: `serviceTier: default`), no Gemini, Codex models (GPT-6.3 Astra) only review and judge.
# Research and information gathering only (no planning, no decisions): claude-haiku-5-5-low as a native subagent. Not a pstack role, kept here as a note.
# defaults: 3
# budget: medium (high)
feature, refactoring: claude-opus-5-6-high
bug-fix: claude-opus-5-6-high
perf-issue: claude-opus-5-6-high
hillclimb: claude-opus-5-6-high
judgment and prose: claude-opus-5-6-high
arena runners: claude-fable-5-2-high, claude-opus-5-6-high
arena cross-judge pool: gpt-6.3-astra-high, claude-opus-5-6-high
swarm workers: claude-opus-5-6-medium
interrogate reviewers: claude-fable-5-2-high, claude-opus-5-6-high, gpt-6.3-astra-high
