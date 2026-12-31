# Pricing

inifore watches your third-party APIs, detects breaking changes, generates fixes, proves them with deterministic gates, and opens PRs. You review. That's it.

## One-liner

**$29 per repo / month. 10 proven fixes included. Every PR tested before it lands.**

## Value metric

**Per repo.** Customers think in repos, not API contracts. You have 30 repos, not "12 APIs watched." Price scales with how much of your codebase we protect — not with how many providers you integrate.

## Tiers

### Free — wedge tier

$0 / month

- 1 repo
- 1 high-churn API (e.g. Stripe, Twilio, OpenAI)
- 2 proven fixes per month
- Deterministic red/green/conformance gates on every fix
- No credit card

This tier is the loop: subscribe to one API, watch one repo, get a tested PR the day a breaking change lands.

### Pro

$29 / repo / month

- Unlimited repos
- Unlimited APIs
- 10 proven fixes per repo per month
- Every fix proven before the PR lands
- Bring your own model key (BYOK) — you pay your model provider directly for inference
  - Note: currently BYOK only. A fully hosted version (we cover inference cost) is coming once we have usage data.
- Fix history and audit trail

### Team

$99 / month (hero plan)

- Up to 5 repos
- Unlimited APIs
- 10 proven fixes per repo per month
- Fix history dashboard
- Priority support
- BYOK — hosted version with covered inference cost coming later

### Scale

$299 / month

- Up to 20 repos
- Unlimited APIs
- 25 proven fixes per repo per month
- Priority models and higher concurrency
- BYOK — hosted version with covered inference cost coming later
- Dedicated support

### Enterprise

Custom

- Unlimited repos
- SSO/SAML
- Self-host option
- SLA + DPA
- BYOK — hosted version with covered inference cost coming later

## What "proven fix" means

Every fix passes three deterministic gates before it becomes a PR:

1. **Red gate** — the failing test on base code
2. **Green gate** — the fix passes
3. **Conformance gate** — the fix conforms to the updated provider spec

No AI-generated PRs that haven't been tested. No silent merges. You review before anything lands.

## Billing

- Monthly or annual (17–20% discount on annual)
- Fixes reset monthly, no rollover
- Overage: additional proven fixes billed at the same per-repo rate
- BYOK: model inference costs go to your provider, not to us

## FAQ

### Understanding inifore

**What is inifore?**

inifore helps engineering teams understand how changes in third-party APIs affect their code. It detects API changes, identifies potentially affected code, and helps developers address the resulting compatibility issues.

**Why do I need inifore if API providers publish changelogs?**

Changelogs tell you what a provider changed. They usually don't tell you whether your application depends on the changed functionality.

inifore focuses on connecting API changes to your actual codebase, so developers can understand which changes matter to them.

**Don't API providers maintain backward compatibility?**

Many providers make efforts to maintain backward compatibility, but APIs still evolve. Changes can include deprecated fields, removed endpoints, modified response structures, changed parameters, and version retirements.

Even a technically non-breaking change can affect applications that rely on particular API behavior.

### Detection and impact analysis

**How does inifore detect API changes?**

inifore monitors changes in the APIs your application depends on and compares newer API definitions or versions against previous ones.

The goal is to identify what changed and whether that change could affect your integration.

**How does inifore know whether a change affects my application?**

inifore examines how your code interacts with the API and correlates those usages with detected changes.

Rather than simply reporting that an API changed, it aims to identify the relevant parts of your codebase.

**Does inifore detect only breaking changes?**

No. Changes can be breaking, potentially impactful, or non-breaking.

Understanding the context of a change matters more than simply counting API changes. inifore helps you distinguish changes that require attention from those that don't.

### Fixing issues

**Does inifore automatically fix broken integrations?**

inifore goes beyond detection by helping developers address affected code and proposing fixes through pull requests.

Developers retain control over reviewing and merging changes.

**Will inifore modify my code without permission?**

No. Proposed changes remain reviewable by your engineering team. You control whether fixes are accepted and merged.

**Does inifore replace integration tests?**

No. Integration tests remain important for verifying application behavior.

inifore addresses a different part of the problem: identifying upstream API changes and understanding their potential impact before they become production issues.

### Adoption and trust

**Which API providers does inifore support?**

inifore is focused on third-party APIs that engineering teams depend on. Provider compatibility depends on the integrations currently supported.

**Does inifore work with private repositories?**

inifore needs access to the relevant source code to understand API usage. Repository support and access permissions depend on the available integrations.

**Is inifore suitable for small teams?**

Yes. API dependencies aren't exclusive to large engineering organizations. Even a small team can have critical dependencies on payment providers, authentication services, communication platforms, and other external APIs.

### Billing and pricing

**Do I need to commit to a plan before trying?**

No. The free tier needs no credit card.

**What counts as a "fix"?**

A PR opened by inifore that passes all three gates. A detected drift that needs no fix is free.

**Can I change plans later?**

Yes, up or down, anytime.

**Why per repo and not per user?**

One eng lead buys for the team. Per seat punishes collaboration; per repo aligns with the risk you're insuring.

**Is this cheaper than hiring someone to watch APIs?**

Yes. One missed breaking change costs more than a year of inifore.

**Is inference cost included?**

Currently you bring your own model key (BYOK) and pay your model provider directly. A fully hosted version where we cover inference cost is coming once we have usage data.
