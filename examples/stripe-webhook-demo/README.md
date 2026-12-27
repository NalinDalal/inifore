# Stripe `account.updated` webhook drift fixture (Phase 5)

## Real provider change (documented source)

- Provider/API surface: Stripe Accounts API and `account.updated` / `person.updated` / `capability.updated` snapshot webhook payloads (`requirements.errors`, `future_requirements.errors`).
- Source: https://docs.stripe.com/changelog/dahlia/2026-07-29/shows-errors-for-eventually-due-requirements (Stripe changelog, 2026-07-29, `2026-07-29.preview`, Dahlia release).
- Old behavior: `requirements.errors` and `future_requirements.errors` only included validation/verification errors for `currently_due` or `past_due` requirements.
- New behavior: those arrays can now include errors whose `requirement` value is also listed in `eventually_due`.
- Expected impact: integrations that assume `requirements.errors.length > 0` means the account is currently blocked will misclassify healthy accounts as blocked after upgrading the webhook endpoint version.

## What is local / controlled

Stripe publishes the change as prose, not as a downloadable OpenAPI webhook payload spec. `specs/before.json` and `specs/after.json` are a **local machine-readable encoding of the documented old/new behavior** for Inifore's deterministic detector; they are not an official Stripe spec file. The `x-breaking-change` annotation marks the documented breaking behavior change on `requirements.errors` (before/after descriptions quote the changelog). The prose changelog excerpt is also included (`specs/changelog-before.md` / `changelog-after.md`) to exercise the prose path.

`repo/` is a disposable application fixture that consumes `account.updated` and contains no hardcoded expected patch.
