# Contributing to Synapse

Report issues and propose changes in this Synapse repository. Include the affected
module, reproduction steps, expected behavior, and relevant tenant or Workspace
scope. Remove credentials and personal data from logs and screenshots.

Read the root [collaboration instructions](../../../AGENTS.md) and
[tenant contract](../../../docs/tenancy-contract.md) before implementation.
Agree on the API contract, data ownership, failure behavior, and acceptance
criteria for a feature before changing it.

From the repository root, start the web client with:

```bash
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

Use the existing TypeScript, ESLint, and Prettier conventions. Run checks and tests
for the affected behavior. Describe validation evidence and remaining limitations
in the [pull request template](./PULL_REQUEST_TEMPLATE.md); a build alone does not
verify a feature.

Keep original copyright and license notices. The UI template source and its
license are documented in [the web README](../README.md) and
[third-party notices](../../../THIRD_PARTY_NOTICES.md).
