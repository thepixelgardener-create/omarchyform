# Documentation guide

The [main README](../README.md) is the start page: what Omarchyform is, how to
install it and where to send feedback. The manual is split into four pages:

- [Install, update and remove](install.md): binding a key, the desktop entry,
  dependencies and the versions it was tested against.
- [Using the board](guide.md): every key and command, notes, connectors,
  backgrounds, boards, split view, sharing and saving.
- [Boards on disk and the command line](files.md): the library layout, the
  board file format and `bin/omarchyform`.
- [Development](development.md): running from a clone, the source layout,
  tests, benchmarks and platform notes.

The [changelog](../CHANGELOG.md) separates unreleased work from tagged releases.

## Current development

- [Contributing](contributing.md): ownership, persistence and regression
  requirements for code changes.

- [Roadmap](roadmap.md): completed work, unreleased features and future scope.
- [0.7 candidate](connector-editing-plan.md) for editable, labeled connectors,
  with [timings](performance.md#editable-connectors--2026-12-13) and outstanding release checks.
- [Competitive landscape, 2026-10-26](competitive-landscape-2026-10-26.md): expanded competitors, multiple filters, niche hypotheses and essential-feature priorities.
- [Competitive review, 2026-10-25](competitive-review-2026-10-25.md): researched,
  challenged priorities; a proposal rather than a change to the release roadmap.
- [Split view and timeline](splitview-timeline-plan.md): split view's
  implementation decisions and validation results. The history and timeline it
  also planned were removed after 0.4.10.
- [CLI and board format](for-agents.md): file schema, command-line operations
  and safe ways to edit boards programmatically.
- [Performance](performance.md): dated measurements and their limits.
- [Omarchy compatibility](omarchy-compatibility.md): host integration and tested
  behavior; each dated result applies to the version recorded there.
- [Pointer checks](pointer-checks.md): isolated manual interaction checks.
- [Security review](security-review.md): boundaries and recorded checks.
- [Usability checklist](usability-checklist.md): prompts for observing real use.
- [Marketplace listing](marketplace-listing.md): directory wording and rationale.

## Historical reviews and handoffs

These explain past decisions. Their original findings and test counts are
historical evidence, not current task lists:

- [Architecture review, 0.4.5](architecture-review-0.4.5.md)
- [Competitor analysis, 0.4.5](competitor-analysis-0.4.5.md)
- [Product review](product-review.md)
- [Submission readiness](submission-readiness.md)
- [Claude usability handoff](claude-usability-plan.md)
- [Follow-up fixes](claude-review-followups.md)
- [Next usability pass](usability-next-pass.md)
- [Earlier dev review fix plan](dev-review-fix-plan.md)
