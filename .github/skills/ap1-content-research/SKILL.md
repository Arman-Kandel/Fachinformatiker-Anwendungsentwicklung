---
name: ap1-content-research
description: Research and validate AP1 learning content for the IHK learning platform using approved sources and concise original summaries.
---

# AP1 content research

Use this workflow when adding or revising AP1 learning modules, questions, or source evidence.

## Research

- Start with sources already marked `approved` in `sources/catalog.json`.
- Use available web research tools to verify that a source is current and supports the specific claim. Prefer official regulations, standards, and vendor documentation.
- Treat the IT-Berufe-Podcast page as a secondary study guide, not as content to reproduce. Record cluster titles and anchors when useful, then write original, concise summaries.
- Do not save or reproduce the page's full topic lists, article text, or substantial verbatim excerpts. Keep research output temporary unless a user requests and has rights to retain it.
- If an essential claim cannot be verified from an approved source, do not add it. Ask for a suitable source or leave the claim out.

## Content and citations

- Every factual statement in module sections and every quiz question must have a matching `sourceRefs` entry.
- `sourceRefs.sourceId` must refer to an `approved` source in `sources/catalog.json`; `section` must identify the precise page section.
- Keep `quote` to a short excerpt that directly supports the statement. Add corresponding evidence to the catalog and verify exact matches.
- Write explanations and distractors in original wording. Avoid unsupported detail and ambiguous correct answers.
- Preserve existing question IDs and add new IDs sequentially.
- Keep modules small, testable, and consistent with the existing JSON schemas.

## Validation

- Verify each source reference against catalog evidence.
- Check module IDs, unique question IDs, required question counts, and that every new module has learning objectives and theory sections.
- Run `npm run check` after code or content changes.
