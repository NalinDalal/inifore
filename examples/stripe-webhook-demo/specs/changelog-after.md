# Stripe API Changelog (excerpt from 2026-07-29)

## Shows errors for eventually due requirements (breaking change)

In the Accounts, Persons, and Capabilities APIs, validation and verification errors can now appear in the `requirements.errors` and `future_requirements.errors` arrays for `eventually_due` requirements. The `account.updated`, `person.updated`, and `capability.updated` webhook events can also include these errors in their Account, Person, and Capability payloads.

Previously, `requirements.errors` and `future_requirements.errors` only included errors for requirements that were currently due or past due. If your integration assumes that `eventually_due` requirements don't have corresponding errors, update your code to handle errors for those requirements.

Source: https://docs.stripe.com/changelog/dahlia/2026-07-29/shows-errors-for-eventually-due-requirements
