# First Customer Finder · Driftlock run 02

Driftlock \(Innifore\) · 2026-12-19

**2 potential customers · No outreach sent**

Two segment-1 CRM leads, both Tier B \(all five ICP answers present except can\_approve\). Each has a named engineer, a real repository, one concrete Stripe migration task, and a route I verified today. IntelliFlow-CRM is the stronger of the two: the issue was opened yesterday, the repo was pushed today, and the author already wrote the fix plan. Twenty is well-routed on all three requested channels but its issue is closed with an explicit 'nothing to change today', so the loss is deferred and it may be a vitamin. Buying authority is unproven on both — that is the only thing missing for Tier A. Invoice Ninja's SemoTech shows the strongest pain evidence found this week \(holding local patches, deferring an upgrade\) but sits in segment 2 with no public route, so it is queued rather than mixed into this batch.

## Search brief

- **Target:** Engineering teams that own production code consuming third-party APIs — segment 1, messaging and support products with provider integrations \(CRM included\), per Shared/Driftlock-ICP-2026-12-16.md
- **Scope:** GitHub issue search for open or explicitly deferred Stripe API-version migration tasks in CRM/helpdesk/inbox products, plus X and LinkedIn route discovery. Deduplicated against Driftlock-Evidence-DNC.csv \(89 rows\) and runs 01-08. One segment only; no mixing with segment 2.
- Scores prioritize research; they are not purchase probabilities.

## This round

Previously seen excluded: 0 · Rejected: 0 · Already contacted/outcome recorded: 0

## Start here

**Talysson Oliveira — IntelliFlow CRM \(Leangency\) — 95/100**

Issue \#1683 was opened 2026-12-18 \(yesterday\) and the repository was pushed 2026-12-19 \(today\). The work is live, not historical.

**Next step:** Send the cost-and-prior-attempts question to his published email and LinkedIn. Do not describe Driftlock until he answers. No X route exists — do not guess a handle.

## Shortlist

| Rank | Prospect | Score | Target role | Contact route |
| --- | --- | ---: | --- | --- |
| P1 | Talysson Oliveira — IntelliFlow CRM \(Leangency\) | 95 | Founder and full-stack engineer responsible for the Stripe integration | [Published email talyssonsoliveira@gmail.com on taly.dev](https://taly.dev/) |
| P2 | Etienne Jouan — Twenty \(open-source CRM\) | 79 | Software Engineer at Twenty, assignee on the Stripe billing integration | [LinkedIn profile of Etienne Jouan, Software Engineer @ Twenty](https://fr.linkedin.com/in/etiennejouan) |

## P1 · Talysson Oliveira — IntelliFlow CRM \(Leangency\)

**95/100 · Problem aware · New discovery**

Stable ID: `p_c2d8636ebfce66`

**Public signal:** His own issue states the Stripe API version is pinned separately in four places \(billing.router.ts, integrations.router.ts, the worker, setup-invoice-gateway.ts\) and that three calls — GET /v1/invoices/upcoming, expand\[\]=data.charge, invoice.payment\_intent — are valid at 2024-12-18.acacia but removed at 2025-03-31.basil, so 'any bump in one place breaks these silently'.

**Observed evidence:** GitHub issue talyssonoliver/IntelliFlow-CRM\#1683, opened 2026-12-18 by talyssonoliver: names the three removed calls, the four separate pin sites, and proposes one exported constant plus a test that fails when the version changes while the three uses remain. Repo pushed 2026-12-19.

**Source:** [stripe: pin the API version in one place; three calls break at 2025-03-31.basil](https://github.com/talyssonoliver/IntelliFlow-CRM/issues/1683) · Published: 2026-12-18 · Checked: 2026-12-19

**Why it fits:** A CRM whose own code calls the Stripe API directly, with a concrete migration task and a named owner who diagnosed it himself. This is exactly the ICP wedge: an announced provider change mapped to specific affected call sites.

**Why now:** Issue \#1683 was opened 2026-12-18 \(yesterday\) and the repository was pushed 2026-12-19 \(today\). The work is live, not historical.

**Who:** Founder and full-stack engineer responsible for the Stripe integration (observed)

**Where:** [Published email talyssonsoliveira@gmail.com on taly.dev](https://taly.dev/)

Route evidence: [Supporting public page](https://taly.dev/) · Checked: 2026-12-19

He publishes the address himself under 'Get in touch' alongside LinkedIn and GitHub. Personal address of the issue author, so it reaches him directly rather than a company inbox. Use a low-volume, relevant technical message; a visible address is not consent for promotional follow-up.

**Next step:** Send the cost-and-prior-attempts question to his published email and LinkedIn. Do not describe Driftlock until he answers. No X route exists — do not guess a handle.

**CTA:** What is the four-way Stripe pin costing you right now, and what have you already done about it?

### Draft — not sent

> Hi Talysson — read IntelliFlow-CRM \#1683, opened yesterday. The Stripe version is pinned in four places \(billing.router.ts, integrations.router.ts, the worker, setup-invoice-gateway.ts\), and three calls — GET /v1/invoices/upcoming, expand\[\]=data.charge, invoice.payment\_intent — are already dead at 2025-03-31.basil. What is the four-way Stripe pin costing you right now, and what have you already done about it? You already wrote the ADR and the failing-test idea, so my guess is it is written down and parked rather than on a clock — I would rather hear it from you than assume. If it is useful I can send back what I find on those three call sites.

**Check before contacting:** Issue \#1683 has zero comments and the repo has no stars, so he may be the only engineer — buying authority is plausible but unproven, which is the one thing short of Tier A. The project is described as an active build; production use with paying users is not confirmed. No X account found, so this lead covers mail and LinkedIn only.

Score breakdown: pain strength 4/5 · product fit 5/5 · timing 5/5 · reachability 5/5 · evidence quality 5/5

- [Repository confirms Stripe handlers and webhooks exist in their own code: packages/adapters/src/payments/stripe/handlers/invoices.ts and apps/api/src/webhooks/stripe-webhook.ts. Pushed 2026-12-19.](https://github.com/talyssonoliver/IntelliFlow-CRM)
- [LinkedIn profile he links himself from taly.dev, titled 'Full-Stack / Product Engineer \| TypeScript'. Second verified route to the same person.](https://www.linkedin.com/in/talyssonoliveira)
- [His London agency, which lists Stripe checkout among live client products — corroborates that he maintains production code calling third-party APIs.](https://leangency.com/)

## P2 · Etienne Jouan — Twenty \(open-source CRM\)

**79/100 · Trigger present · New discovery**

Stable ID: `p_872a3430334da3`

**Public signal:** Twenty creates its Stripe client with no apiVersion, so it inherits the stripe package pin. 20.4.1 pins 2026-02-25.clover; stripe-node 23 pins 2026-09-30.endive, where billing\_cycle\_anchor on subscription updates became an object. Their code sends anchor: 'now' as a string, so after the bump it needs \{ type: 'now' \}. The assignee confirmed the bump will not compile until it is fixed.

**Observed evidence:** GitHub issue twentyhq/twenty\#29385, opened 2026-10-31, assigned to etiennejouan, closed 2026-11-02. Comment by etiennejouan: 'stripe is pinned to 20.4.1 \(clover\), where billing\_cycle\_anchor must still be a string... When we move to v23, anchor is typed as Stripe.SubscriptionUpdateParams.BillingCycleAnchor, which is an object there, so the bump won't compile until it's fixed. It will be handled as part of that upgrade, with the webhook endpoint version.'

**Source:** [Subscription updates send billing\_cycle\_anchor: 'now', which Stripe rejects from 2026-09-30.endive \(stripe-node v23\)](https://github.com/twentyhq/twenty/issues/29385) · Published: 2026-10-31 · Checked: 2026-12-19

**Why it fits:** A CRM that consumes the Stripe billing API in its own server code, with a named engineer who owns the integration and has already stated the exact fix and the exact blocker. Maps directly onto turning an announced API change into reviewable migration work.

**Why now:** Stripe endive shipped 2026-09-30, so the breaking shape is already live in the provider's API. The task is parked but explicitly queued behind the v23 bump, not abandoned.

**Who:** Software Engineer at Twenty, assignee on the Stripe billing integration (observed)

**Where:** [LinkedIn profile of Etienne Jouan, Software Engineer @ Twenty](https://fr.linkedin.com/in/etiennejouan)

Route evidence: [Supporting public page](https://fr.linkedin.com/in/etiennejouan) · Checked: 2026-12-19

Named engineer and assignee on the issue; profile states 'Software Engineer @ Twenty' and was reached in search results today. Reaches him directly rather than a shared inbox. Use a low-volume, relevant technical message; a visible profile is not consent for promotional follow-up.

**Next step:** Lead with LinkedIn to Etienne directly. Use contact@twenty.com only if LinkedIn goes unanswered. X @twentycrm is the company account and is a fallback, not the first move.

**CTA:** What is holding the stripe v23 bump right now, and what have you already done about it?

### Draft — not sent

> Hi Etienne — your comment on twentyhq/twenty\#29385 \(Nov 2\) is the clearest statement of this problem I have read all week: stripe stays pinned to 20.4.1/clover because switching billing\_cycle\_anchor to \{ type: 'now' \} now would break interval changes, and the bump to v23 will not compile until it is fixed. What is holding the stripe v23 bump right now, and what have you already done about it? Is it scheduled work, or parked until something forces it? Happy to send what I find on those call sites if useful.

**Check before contacting:** Issue \#29385 is closed and Etienne explicitly wrote 'Nothing to change today' — the loss is deferred until Twenty moves off stripe 20.4.1, so this may be a vitamin rather than a bleeding wound. It still has a dated provider change and a named owner, but do not treat it as urgent. contact@twenty.com is a company inbox published in Twenty's Terms of Service, not his address. @twentycrm is the company account. No personal X handle found.

Score breakdown: pain strength 3/5 · product fit 5/5 · timing 3/5 · reachability 4/5 · evidence quality 5/5

- [Their own Stripe client is created without an apiVersion, which is why the package pin decides the shape they get. Confirms the code calls a third-party API directly.](https://github.com/twentyhq/twenty/blob/e71ed014d2ae/packages/twenty-server/src/engine/core-modules/billing/stripe/stripe-sdk/services/stripe-sdk.service.ts)
- [The provider change itself: billing\_cycle\_anchor became polymorphic in the 2026-09-30.endive release. Independent confirmation of the change signal and its date.](https://docs.stripe.com/changelog/endive/2026-09-30/polymorphic-billing-cycle-anchor)
- [Twenty publishes contact@twenty.com in section 22 of its Terms of Service, giving a company mail route as a fallback.](https://twenty.com/terms)
- [Company X account, returned HTTP 200 when checked today. Fallback route only; it is an org account, not the engineer.](https://x.com/twentycrm)

## Recurring patterns

- **Stripe is the only provider change with a real artifact** (2): Every qualifying lead in this batch traces to a Stripe API-version change \(basil removals and the endive polymorphic billing\_cycle\_anchor\). Searches for SendGrid, Twilio, Slack, Resend, Postmark and Mailgun breakage returned no open issue with a named owner, so Stripe is where the evidence currently is.
- **Named engineers are reachable, buying authority is not** (2): Both leads have an identified engineer with a verified route — a published personal email and a LinkedIn profile. Neither shows any evidence of being able to approve a paid evaluation, which is the single field separating both from Tier A.

## Seven-day manual plan

- **Approach:** Ask what the deferred Stripe migration is costing today and what has already been done about it. Do not describe Driftlock in the first message.
- **First step:** Send the IntelliFlow-CRM question first, by his published email and LinkedIn — it has the freshest signal and the strongest prior-attempt evidence.
- **Follow-up:** Send the Twenty question to Etienne Jouan on LinkedIn the same day. If either replies, the exchange is discovery, not proof; proof remains a merged PR or a payment.
- **Validation target, not a forecast:** One substantive reply that states a cost and a prior attempt. A reply is validation of the problem, never a customer, pilot or traction.

## Limits

- These are potential customers inferred from public signals, not confirmed buyers.
- A public contact route is not consent to receive promotion.
- can\_approve is not evidenced for either prospect, so both are Tier B rather than Tier A. Buying authority must be established by a reply, not inferred.
- SemoTech / Invoice Ninja issue invoiceninja/invoiceninja\#12070 is excluded from this batch: it is segment 2 \(accounting\), the upstream issue is closed as fixed, and no public email, LinkedIn or X route exists on the GitHub profile. The pain evidence is the strongest found this week — they hold a local confirm-time mandate\_data patch and said 'We'll review the next release before upgrading so those tokens don't silently go inactive and stop auto-bill'. Queue for a segment-2 batch once a route is found; do not mix into this one.
- Arnav Angarkar / fossasia eventyay issue \#8135 is excluded as a repeat: Driftlock-Evidence-DNC.csv row 70 records a SENT GitHub comment on 2026-12-17.
- Inky123 \(apidrift-check\) is disqualified: they build a competing tool that checks code against Stripe releases and opened the Twenty issue with it.
- Aubert Nungisa / nzila-os issue \#1109 is excluded: an internal multi-app monorepo that fits neither ICP segment cleanly, with no verified contact route.
- QuackbackIO/quackback issue \#293 and better-auth issues \#5976 and \#5780 are excluded: the first is their own RFC 5321 local-part bug rather than a provider change, and the latter two are closed and dated 2025.
- Hylo and z8 were already produced by run 01 and are filtered from this report by history; they are not new prospects.
- No X-reachable engineer with an open provider-change task was found despite repeated targeted searches. X coverage in this batch comes from Twenty's company account only. Talysson Oliveira has no X account.
- LinkedIn returned HTTP 999 to automated requests, which is its standard bot response rather than a broken link; both profiles were confirmed present in search results with matching titles today.
- Per ICP section 6, nothing here is proof. No merged PR and no payment exists. Every item is discovery.

## Refine the next round

Reply with the ranks from this report, for example: “P1 fits; P2 does not because …”. State any general preference explicitly.

History and status changes stay local. Feedback does not train a model or send messages.
