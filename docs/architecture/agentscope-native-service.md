# AgentScope native data plane (v2.0.12)

Synapse is the authenticated control plane; AgentScope owns its resource records,
chat state, queues, event streams and execution. The platform has no AgentScope
Python dependency. The native runtime has no Synapse Python dependency.
The old execution tables and migrations are retained for rollback/export only.
No destructive data migration is performed.

## Development deployment

Build the normal Synapse edition manifest first. In .env add a newly generated
32+ character AGENTSCOPE_INTERNAL_TOKEN, AGENTSCOPE_DB_PASSWORD, and
AGENTSCOPE_DATABASE_URL=postgresql+asyncpg://agentscope:<URL-encoded-password>@agent-db:5432/agentscope.
For trusted local testing only set AGENTSCOPE_TRUSTED_LOCAL=true.

Run docker compose --profile agentscope up -d --build. AgentScope is available
through /api/v1/ai/native/ on Synapse, never a public AgentScope port. Use a
Synapse model gateway API key to create an OpenAI credential; the proxy pins the
base URL to the gateway. A fresh native database is separate from the platform.

LocalWorkspace is not a tenant sandbox; do not expose this development
deployment to untrusted users. For production use the K8s backend, private
networking, dedicated Redis/PostgreSQL, sandbox network policy, workload quotas
and a single migration job. Pin image digests and rotate internal credentials.

## Contract and scope

Native agent/credential/session CRUD, text chat, queue, interrupt and SSE
are enabled. The bridge derives an opaque owner ID from authenticated tenant,
workspace and user; defaults to no cross-owner sharing. Read/configure/execute
are enforced separately. Explicit workspace bindings and arbitrary provider
URLs are denied. The native service validates the internal token and scoped ID.

For this first version, advanced workspace operations, arbitrary MCP endpoints,
SOP, channel, knowledge, voice and schedules are not exposed to browser clients.
They require separate security and permission tests (including scheduled runs
after membership revocation). AgentScope's full API remains in the internal
service, not duplicated in Synapse. Scheduler defaults off. Do not claim complete
feature parity with the old workbench.

## Cutover and rollback

Old conversation/workflow/run IDs are not valid in the native API. Export legacy
records before migrating business definitions; do not blindly copy encrypted
credentials or runtime state. Existing database rows remain untouched. Stop
old agent-worker containers before cutover (use --remove-orphans when appropriate).
A rollback requires restoring the prior application image and stopping native
traffic; it does not require dropping the native database.

## Validation gates

Run platform tests and frontend typecheck, build both Docker images, test gateway
credential creation and native chat, check unauthorized/cross-workspace reads
and mutations, SSE reconnection, interruption, two-replica session locking and
resource limits before production. A singleton scheduler plus durable business
idempotency is needed when scheduling is enabled. The native service has not
been load-tested by this change.

The Kubernetes template is deploy/agentscope/kubernetes.yaml. Split the migration
Job from the Deployment/Service and wait for successful migration before rollout.
Provide the agentscope-runtime Secret (AGENTSCOPE_DATABASE_URL,
AGENTSCOPE_INTERNAL_TOKEN, AGENTSCOPE_REDIS_HOST and optionally Redis password),
a restricted runtime ServiceAccount, sandbox namespace and network policies.
This is a deployment template, not a turnkey production cluster.

The initial browser UI polls native messages. Only plain user text is accepted;
HITL resume and queue editing are not yet exposed. Internal SSE passthrough exists
but is not consumed by the initial browser UI. Existing legacy workbench smoke
scripts and old UI components are archival and need replacement before CI parity.
