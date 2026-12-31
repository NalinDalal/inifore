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
- Fix history and audit trail

### Team

$99 / month (hero plan)

- Up to 5 repos
- Unlimited APIs
- 10 proven fixes per repo per month
- Fix history dashboard
- Priority support
- BYOK

### Scale

$299 / month

- Up to 20 repos
- Unlimited APIs
- 25 proven fixes per repo per month
- Priority models and higher concurrency
- BYOK
- Dedicated support

### Enterprise

Custom

- Unlimited repos
- SSO/SAML
- Self-host option
- SLA + DPA
- BYOK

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
