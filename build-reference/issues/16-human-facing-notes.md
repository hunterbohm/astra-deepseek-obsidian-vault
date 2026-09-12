# 16 — Remove implementation markup from working notes

**Execution:** accepted
**Status:** ready-for-agent
**Blocked by:** 13 (accepted)

Hunter explicitly requested deletion of unnecessary/slop properties and all HTML implementation comments from the human-facing vault on2026-09-11. This supersedes physical frontmatter/HTML-marker storage details in C2/C3/C7, while preserving their behavior, identity, readiness, retry, observations and writing protections. No further approval is required.

## Owned scope

Shared storage/metadata/initialization representation; templates and shared views needed to consume it; meaningful migration/restart regression tests. Source-only isolated worktree. Root owns live migration, snapshot, cleanup and UI. Pi15 independently owns Today entry and workspace files/test15; do not touch them.

## Design boundary

- No HTML implementation comments in user notes or new template output. Preserve ordinary writing, headings and working embeds. No CSS-only disguise.
- Move implementation-only initialization and generated-region/tab-state bookkeeping to one System/Data sidecar. Treat the adapter as an explicit serialization boundary: existing pure internal render/parse helpers may still use a logical representation, provided comments never persist to human note files, the sidecar accurately records the owned generated content, and unrecognized/edited generated regions fail closed instead of deleting writing.
- Keep persistent UUID identity in the source where required for unambiguous rename/duplicate detection; retain native TaskNotes fields, including recurrence history, dates/status/title/type/id. Never replace TaskNotes authority. Remove empty optional properties and duplicated internal creation metadata from visible frontmatter where safely sidecar-backed. Do not infer creation timestamps from filesystem mtimes or overwrite past values. Preserve creation-day navigation and origin links as useful links.
- Keep meaningful project/relationship/resource fields: status, area/client/projects/contacts/participants, outcome/completion criteria, meeting time, resource type/topics. Native TaskNotes fields are functional, not slop. Non-task title duplicates may be sidecar-backed if all readers preserve behavior. Core date/week identity and required style hooks can remain when functional; do not invent a hidden competing task database.
- Shared adapter reads/updates must consistently merge/split sidecar data, honor deletions/updates, preserve unknown fields and handle ordinary native edits/renames. Direct view/cache reads of moved fields must use the shared reader. Preserve actual initialization proof: sidecar readiness may be recorded only after template processing completes, never before. Missing/corrupt sidecar fails visibly and must not claim successful initialization or empty data.
- New template creation and migration both must work. No broad reset, no removal of authored HTML comments: remove only recognized demo implementation comments from existing notes. For templates under System, remove generated comment output; source-code comments may remain inside necessary code files.
- A migration command must provide dry-run inventory and produce recoverable, exact before/after records. Root executes it only with runtime stopped and a verified snapshot. Existing fields/comments are read before migration, source identity/content verified, internal fields copied before removal, and retry is idempotent.
- Ordinary editor writing and generated tabs must still work after reload. A native task edit must preserve native fields. Rename/archive and pending-operation recovery must still work. File readiness cannot depend on comments that no longer exist.

## Verification

Focused highest-seam tests for migration idempotency, no visible internal comments/empty metadata, exact writing preservation, new creation, missing sidecar, rename/archive, tab persistence and retry. Use existing suite as compatibility evidence; do not weaken behavior assertions merely to make counts pass. Root reviews source and actual Obsidian notes before acceptance.

## Cost and execution

Pi only, opencode-go/deepseek-flash (DeepSeek4.1 Flash). No Codex/Astra subagents. Work directly without subagents unless a small independent check is necessary. No live app access, no cleanup or main edits. Report a concrete mismatch rather than silently discarding required state. Stop with a scoped commit and migration/proof instructions.

Fresh demo-16 wC:pJ, session01a092c6-6486-75a0-87f3-7529f4b8c948, baselined9497fa, verified DeepSeek4.1 Flash/High. Source-only, root app/migration lease.


### Final Codex acceptance

Accepted after source review, native verification and the final external 565-test/checkJs pass. See ../reviews/16-acceptance.md. Hunter recorded final product review remains pending. Development records now live outside the human vault.
