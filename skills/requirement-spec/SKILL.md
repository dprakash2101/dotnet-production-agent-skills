---
name: requirement-spec
description: Turn the user's rough requirement notes (any language mix, such as Telugu or Hindi written in English letters) about the requirement, the existing flow and the intended change into a precise implementation spec, then wait for approval before editing. Use when the user pastes informal notes or a plan to be specified, not when they ask to implement directly.
---

# Requirement spec

The user has already done the design thinking. Convert their notes into a precise spec; do not redesign their approach.

## 1. Understand

1. Translate the notes into precise English. Keep the user's order of steps and their terms for domain concepts.
2. Read the code behind the existing flow they describe (endpoints, services, repositories, DTOs, configuration, messaging) before writing anything. Name real files and members; never invent them.
3. If the approach has a real problem (a defect, a breaking contract change, a missed dependent), record it under Concerns. Do not silently change the approach.
4. Where the notes are ambiguous, ask. Do not fill gaps with assumptions presented as requirements.

## 2. Write the spec in this structure

1. **Goal**: one or two sentences.
2. **Existing flow**: how it works today, with file and method names.
3. **Change**: what will differ, step by step, in the user's order.
4. **In scope / Out of scope**: anything the notes do not mention is out of scope unless the change truly requires it; say why when it does.
5. **Files to change**: path and intended change for each. Mark shared code consumed by other APIs or services (see `shared-code-impact`).
6. **Contract changes**: request/response models, status codes, headers, events, schema. Write "None" when there are none (see `api-contract-safety`).
7. **Edge cases**: nulls, empty collections, duplicates, retries, timeouts, authorization failures, and cases specific to this flow.
8. **Tests**: unit and integration tests to add or update.
9. **Done when**: a checklist the user can verify.
10. **Concerns / Questions**: problems found and anything unclear in the notes.

Keep it proportionate: a small change gets a short spec, but every section is present (write "None" where empty).

## 3. Stop for approval

Present the spec and wait. Do not edit files, run builds or run tests until the user explicitly approves (for example "go").

After approval, implement with `dotnet-implementation`, touching only the files listed under Files to change. If the work needs a file outside the spec, stop and say why before editing it. Never delete a file without asking. Validate once the whole change is complete (`targeted-validation`), then finish with `diff-review` against the spec's Done when checklist.

If the user changes the requirement mid-way, update the spec first and get approval again (see `context-reset`).
