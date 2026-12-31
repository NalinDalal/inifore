# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are backend and platform engineers who own a codebase that depends on third-party provider APIs. They are usually on call for, or responsible for, production incidents caused by an upstream API change. They work in the codebase during working hours and need to know, fast: did a provider break my code, where, how badly, and is there a fix I can trust.

Secondary users are engineering leads reviewing what Inifore changed before approving a pull request.

## Product Purpose

Inifore monitors the third-party APIs a customer's codebase depends on, detects when those providers change their contracts, determines the impact on the customer's actual code, and prepares a repair that is verified before delivery.

The product exists because provider changes are silent: a field keeps its name and type but changes meaning, and nothing in the type system catches it. Success means a change is detected before it reaches production, its impact is traced to specific source lines, and a fix arrives with evidence that it works rather than a plausible-looking diff.

## Positioning

Inifore binds a changed provider field to the exact line of customer code that reads it, then runs proof gates that the repairing agent does not control. A neighbouring product could copy the detection or the agent. It could not copy the binding to source lines plus independent verification, because that requires reading the customer's code and owning the gate logic.

The engine never grades its own work. Detection, matching, and the proof gates are deterministic. Inifore itself calls no language model. It invokes an external agent command that the customer configures, and that agent writes the patch. The gates then decide whether the patch counts.

## Operating Context

- Inifore runs as a local or hosted backend daemon that owns the database, jobs, scheduler, and recovery. The web client is a replaceable API client.
- Work continues when the browser is closed. The backend owns running investigations and proofs.
- The customer connects a repository either as a local folder on the machine or through a GitHub App installation.
- The customer configures an external agent command and, optionally, an AI credential, in Settings. Detection works without AI; explanations and fixes require it.
- Auto-sync interval and autopilot are server-side settings. Manual "Sync now" always works.
- Pull requests stay as drafts. Merging is a human action in GitHub, never performed by Inifore.
- The customer reviews the change, then the impact, then the proposed patch and its gate results, then the pull request.

## Capabilities and Constraints

Confirmed capabilities:

- Provider discovery from a codebase, resolving packages, imports, and URLs to known providers.
- Provider source watching, with per-source kind (structured spec versus changelog) and origin (declared, discovered, manual, override).
- Baseline capture per repository, recording the fields the code reads.
- Deterministic diff detection against structured provider specs, and prose-level detection against changelogs.
- Deterministic impact matching to `file:line` with the field name and a code snippet.
- Investigation via an external agent, producing a classification (`affected`, `potentially_affected`, `not_affected`) with confidence and summary.
- Remediation via an external agent, producing a patch, changed files, and proof gate results.
- Proof gates: red, green, conformance, and test integrity. A remediation is `proven` only when its gates pass and test integrity is preserved.
- Draft pull request creation on GitHub, and pull request status refresh.
- Background jobs with progress, status, message, attempt count, and error.
- Settings for AI credentials, API keys, agent configuration, and automation.
- Repository endpoint search (`/api/v1/repos/:id/endpoints`) returning provider, target, pattern, file, line, snippet.

Constraints:

- Inifore itself never calls a language model. The agent is an external command.
- Prose changelogs cannot always bind to code. Structured provider specs produce the strongest impact evidence. The interface states which sources are prose-only.
- Static discovery cannot follow every dynamic or indirect data path. It can miss drift.
- Proof covers the customer's tests and contract conformance, not live production behavior.
- Local auth and local repositories are opt-in via environment flags and must stay off in production.
- GitHub webhooks are rejected without a valid HMAC. OAuth tokens are encrypted at rest.
- The frontend is a pure API client. It holds no secrets beyond an optional in-memory API key for this page session.

## Brand Commitments

- Name: Inifore. The word "Inifore" is not the product name and must not appear in the interface.
- The marketing landing page has an established "Color Field" editorial identity: coral, burnt orange, cobalt, and acid lime, oversized display typography, overlapping colour planes, and deliberately anti-SaaS composition. It is a separate visual layer and must not be damaged by authenticated-app changes.
- The authenticated application has an official product palette: Midnight Navy, Signal Blue, Drift Teal, Alert Amber, Ice Cyan, Graphite, Slate, Steel, Cloud, White.
- Alert Amber is reserved for real API drift and meaningful warnings. It is never decorative.
- Drift Teal signals verified, resolved, and genuinely successful states only.
- Status is never communicated by colour alone.
- Product interface typography is Inter. A technical monospace covers code, identifiers, timestamps, and provenance.
- Voice: precise, plain, engineering-first. No "revolutionary", "next-generation", "seamless", or "AI-powered magic". No invented testimonials, customer logos, customer counts, performance statistics, or certifications.

## Evidence On Hand

- Recorded Stripe webhook fixture: a documented `requirements.errors` semantic change (2026-08-06) with a before/after patch at `src/webhook.mjs:16`, a regression test, four proof gates, and a draft PR. Used in the landing page change record.
- A real GitHub repository checkout with the OpenAPI spec served locally, used for end-to-end proof runs.
- Provider registry in `src/providers.ts` with known packages, changelog URLs, and structured spec URLs. Only Stripe and GitHub have structured specs in the registry today; Twilio, OpenAI, Anthropic, AWS, Firebase, Supabase, Slack, p5.js, Zendesk, and Mapbox are changelog or release-note sources.
- Product docs: `docs/architecture.md`, `docs/ux-audit.md`, `AGENTS.md`.

Absences that future work must not fabricate: no customer logos, no testimonials, no performance benchmarks, no security certifications, no uptime claims, no provider integrations beyond the registry, no successful repair counts beyond what the backend records.

## Product Principles

1. Evidence over assertion. Every claim in the interface traces to a record the backend holds.
2. The engine decides, the agent proposes. Nothing reaches a pull request without independent gates.
3. Show the source line. An impact without `file:line` is a guess.
4. Honest limits. The interface states what the product cannot do as plainly as what it can.
5. Dense where it matters, calm where it does not. Technical screens reward scanning, not decoration.

## Accessibility & Inclusion

WCAG AA contrast in both themes. Keyboard operation for every interactive element, including the proof tabs and dialogs. Status conveyed by text and shape as well as colour. Reduced motion honoured: state changes become instant under `prefers-reduced-motion: reduce`. Long identifiers and code must overflow without breaking layout.
