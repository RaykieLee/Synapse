# Wave 1.2 + Wave 1.3 Backend Independent Verification Report

- **Date**: 2026-12-05
- **Branch**: `feat/fast-vben-platform`
- **Verified Commit**: `809cc0ca3e477ab5290f70b20b3e75998bfe4b11` (`feat(api): add Workspace aggregate, dual-scope RLS, and Wave 1 UX contract fixes (W1.3)`)
- **Verifier Role**: Independent Verifier (read-only audit; zero product files edited)
- **Overall Verdict**: **PASS** (Wave 1.2 + Wave 1.3 Backend scope verified against real PostgreSQL 17 + Redis 8 and non-superuser `app_runtime` role, with explicit external-service and Wave 1.4/2–4 limitations documented below)

---

## 1. Summary Matrix

| # | Verification Item | Verdict | Key Evidence |
| --- | --- | --- | --- |
| 1 | No ERP / No AgentScope / No SQLite leftovers + MIT attribution | **PASS** | `grep` scans across `apps/api/app`, `apps/api/tests`, `apps/api/pyproject.toml`, `editions/` returned 0 matches; `THIRD_PARTY_NOTICES.md` preserves Fast-Vben-Admin MIT license & copyright |
| 2 | Ruff lint + Edition build manifests (`items` & `base`) | **PASS** (with DX note) | `ruff check app tests` → `All checks passed!`; both `items` and `base` manifests generated cleanly when required env vars are supplied (bare run without `.env` raises `Settings` `ValidationError`; see §5.1) |
| 3 | Real PostgreSQL 17 + Redis 8 cold start (`scripts/prestart.sh`) | **PASS** | Fresh `postgres:17` + `redis:8-alpine` migrated `platform` → `d8f2b6a4c1e9`, `items` → `items_add_workspace_scope`; `app_runtime` created with `rolsuper=f, rolbypassrls=f`; `initial_data` seeded default tenant + default workspace (`slug="default"`) + superuser `owner` membership as `app_runtime` |
| 4a | Targeted + Broad Pytest Suite (13 test files) | **PASS** | `148 passed, 22 warnings in 72.62s` against real PostgreSQL 17 + Redis 8 |
| 4b | `app_runtime` Non-Superuser Dual-Scope RLS Pytest Run | **PASS** | `10 passed, 3 warnings in 12.11s` connected directly as `POSTGRES_USER=app_runtime` |
| 4c | Security Invariants & Wave 1 UX Contract Gaps (G1–G10) | **PASS** | Verified via code audit, pytest assertions, and 5 additional adversarial live probes under `app_runtime` (including `DELETE /users/{id}` + rejoin, cross-tenant `404 WORKSPACE_NOT_FOUND`, PG RLS `WITH CHECK` & composite FK rejection, and workspace `admin` boundary) |

---

## 2. Detailed Verification Evidence

### 2.1 Zero ERP / AgentScope / SQLite Leftovers & MIT Attribution — **PASS**

Commands executed in `/home/antigravity/RaykieLee/Synapse`:

```bash
grep -rn -iE "\berp\b|agentscope|agent_scope|sqlite|aiosqlite" apps/api/app editions apps/api/pyproject.toml
grep -rn -iE "erp[_./-]|/erp|agentscope|sqlite" apps/api/app editions apps/api/tests
grep -rn -iE "\berp\b" apps/api/tests
```

Observed results:
- All three scans returned zero matches (`NO_MATCHES`).
- `editions/base.yaml` declares only `modules: [platform]`.
- `editions/items.yaml` declares only `modules: [platform, items]`.
- `apps/api/app/modules/` contains only `items/` as a business module directory.
- `THIRD_PARTY_NOTICES.md` (lines 7–44) preserves full MIT License text, `Copyright (c) 2026 Fast Vben Admin`, upstream source URL (`https://github.com/LoD-Dawn/Fast-Vben-Admin`), and upstream inspirations (`Full Stack FastAPI Template`, `Vue Vben Admin`, `Shadcn Admin`).

---

### 2.2 Lint & Edition Manifest Generation — **PASS** (with minor DX note)

1. **Ruff Lint**:
   ```bash
   # Cwd: apps/api
   UV_PYTHON=3.14 uv run ruff check app tests
   ```
   Output: `All checks passed!` (exit code `0`).

2. **Manifest Generation**:
   - First attempted bare execution without `.env` present in the clean checkout:
     ```bash
     UV_PYTHON=3.14 uv run python -m app.modules.generate_manifest --edition items --output /tmp/verify-items-manifest.json
     ```
     Failed with `pydantic_core._pydantic_core.ValidationError` for 5 missing required settings (`PROJECT_NAME`, `POSTGRES_SERVER`, `POSTGRES_USER`, `FIRST_SUPERUSER`, `FIRST_SUPERUSER_PASSWORD`), because importing `app.modules.items.routes` eagerly instantiates `app.core.config.settings = Settings()`.
   - Re-ran with explicit environment variables (matching CI / `.env` runtime):
     ```bash
     PROJECT_NAME=Synapse POSTGRES_SERVER=127.0.0.1 POSTGRES_USER=postgres \
     FIRST_SUPERUSER=admin@example.com FIRST_SUPERUSER_PASSWORD=VerifyPassword123! \
     UV_PYTHON=3.14 uv run python -m app.modules.generate_manifest --edition items --output /tmp/verify-items-manifest.json

     PROJECT_NAME=Synapse POSTGRES_SERVER=127.0.0.1 POSTGRES_USER=postgres \
     FIRST_SUPERUSER=admin@example.com FIRST_SUPERUSER_PASSWORD=VerifyPassword123! \
     UV_PYTHON=3.14 uv run python -m app.modules.generate_manifest --edition base --output /tmp/verify-base-manifest.json
     ```
   - Both exited `0`:
     - **`items` edition**: `schema_version: 2`, `platform_contract_version: 1`, `source_revision: 809cc0ca3e477ab5290f70b20b3e75998bfe4b11`, modules `platform` (`migration_heads: ["d8f2b6a4c1e9"]`) + `items` (`migration_heads: ["items_add_workspace_scope"]`), `manifest_digest: sha256:ccb13b60f9bb20ddc2d0654fcb83781a5ede0c1854b61479b30338fe9a818de4`.
     - **`base` edition**: `schema_version: 2`, `platform_contract_version: 1`, modules `platform` (`migration_heads: ["d8f2b6a4c1e9"]`) only, `manifest_digest: sha256:21fe5f5b661bf65daa85018c7d901a2e093135bcc1b5a1e9d188c2a020d14257`.
   - Temporary manifest files `/tmp/verify-items-manifest.json` and `/tmp/verify-base-manifest.json` were removed immediately after inspection.

---

### 2.3 Real PostgreSQL 17 + Redis 8 Cold Start & Migrations — **PASS**

Isolated temporary containers started on non-conflicting local ports:
```bash
docker run -d --name synapse-verify-pg17 -p 127.0.0.1:55432:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=verify_pg_pass -e POSTGRES_DB=synapse_verify postgres:17
docker run -d --name synapse-verify-redis8 -p 127.0.0.1:56379:6379 redis:8-alpine
```

Cold-start command executed from `apps/api`:
```bash
PROJECT_NAME=Synapse ENVIRONMENT=local APP_EDITION=items \
SECRET_KEY=verify_secret_key_for_testing_only_123456 \
FIRST_SUPERUSER=admin@example.com FIRST_SUPERUSER_PASSWORD=VerifySuperPass123! \
POSTGRES_SERVER=127.0.0.1 POSTGRES_PORT=55432 POSTGRES_DB=synapse_verify \
POSTGRES_USER=postgres POSTGRES_PASSWORD=verify_pg_pass \
APP_RUNTIME_DB_USER=app_runtime APP_RUNTIME_DB_PASSWORD=verify_runtime_pass \
REDIS_URL=redis://127.0.0.1:56379/0 \
UV_PYTHON=3.14 uv run bash scripts/prestart.sh
```

Exit code: `0`. Direct PostgreSQL catalog inspection confirmed:

1. **Alembic Heads**:
   - `public.alembic_version`: `d8f2b6a4c1e9` (`Add Workspace aggregate root, WorkspaceMembership, RLS, and template workspace seed flag.`)
   - `public.alembic_version_items`: `items_add_workspace_scope` (`Upgrade items.item to Workspace dual-scope with composite FK and dual-scope RLS.`)
2. **Non-Superuser Runtime Role (`pg_roles`)**:
   ```text
    rolname   | rolsuper | rolbypassrls | rolcanlogin | rolcreatedb | rolcreaterole
   -----------+----------+--------------+-------------+-------------+---------------
    app_runtime | f      | f            | t           | f           | f
   ```
3. **Seeded Default Tenant, Default Workspace & Owner Membership** (seeded via `POSTGRES_USER=app_runtime python -m app.initial_data`):
   ```text
    tenant_code | is_active | ws_slug | ws_name  | status | is_default | email             | role  | member_status
   -------------+-----------+---------+----------+--------+------------+-------------------+-------+---------------
    default     | t         | default | 默认空间 | active | t          | admin@example.com | owner | active
   ```
4. **Forced Row-Level Security & Policies (`pg_class` + `pg_policies`)**:
   - `public.workspace`: `relrowsecurity=t`, `relforcerowsecurity=t`, policy `workspace_tenant_isolation` (`ALL`, `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid` for both `USING` and `WITH CHECK`).
   - `public.workspacemembership`: `relrowsecurity=t`, `relforcerowsecurity=t`, policy `workspacemembership_tenant_isolation` (`ALL`, `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`).
   - `items.item`: `relrowsecurity=t`, `relforcerowsecurity=t`, policy `items_item_workspace_isolation` (`ALL`, `(tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) AND (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)` for both `USING` and `WITH CHECK`).
5. **Composite Keys & Foreign Keys (`pg_constraint`)**:
   - `public.workspace`: `uq_workspace_tenant_slug UNIQUE (tenant_id, slug)`, `uq_workspace_id_tenant_id UNIQUE (id, tenant_id)`.
   - `public.workspacemembership`: `uq_workspacemembership_workspace_user UNIQUE (workspace_id, user_id)`, `fk_workspacemembership_workspace_tenant FOREIGN KEY (workspace_id, tenant_id) REFERENCES workspace(id, tenant_id) ON DELETE CASCADE`.
   - `items.item`: `fk_items_item_workspace_tenant FOREIGN KEY (workspace_id, tenant_id) REFERENCES workspace(id, tenant_id) ON DELETE CASCADE`.

---

### 2.4 Targeted + Broad Pytest Suite — **PASS**

Command executed from `apps/api` against temporary Postgres 17 (`55432`) + Redis 8 (`56379`):
```bash
PROJECT_NAME=Synapse ENVIRONMENT=local APP_EDITION=items \
SECRET_KEY=verify_secret_key_for_testing_only_123456 \
FIRST_SUPERUSER=admin@example.com FIRST_SUPERUSER_PASSWORD=VerifySuperPass123! \
POSTGRES_SERVER=127.0.0.1 POSTGRES_PORT=55432 POSTGRES_DB=synapse_verify \
POSTGRES_USER=postgres POSTGRES_PASSWORD=verify_pg_pass \
APP_RUNTIME_DB_USER=app_runtime APP_RUNTIME_DB_PASSWORD=verify_runtime_pass \
REDIS_URL=redis://127.0.0.1:56379/0 UV_PYTHON=3.14 uv run pytest -v \
  tests/api/routes/test_workspaces.py \
  tests/api/routes/test_items.py \
  tests/api/routes/test_rbac.py \
  tests/api/routes/test_dashboard.py \
  tests/api/routes/test_login.py \
  tests/api/routes/test_users.py \
  tests/api/routes/test_tenants.py \
  tests/api/routes/test_modules.py \
  tests/modules/items/test_tenant_uow.py \
  tests/modules/test_migrations.py \
  tests/platform/test_platform_tenant_scope.py \
  tests/architecture/test_import_boundaries.py \
  tests/modules/test_module_boundaries.py
```

Result: **`148 passed, 22 warnings in 72.62s`** (exit code `0`).

---

### 2.5 `app_runtime` Non-Superuser Dual-Scope RLS Test Run — **PASS**

Command executed from `apps/api` with `POSTGRES_USER=app_runtime` and `POSTGRES_PASSWORD=verify_runtime_pass`:
```bash
PROJECT_NAME=Synapse ENVIRONMENT=local APP_EDITION=items \
SECRET_KEY=verify_secret_key_for_testing_only_123456 \
FIRST_SUPERUSER=admin@example.com FIRST_SUPERUSER_PASSWORD=VerifySuperPass123! \
POSTGRES_SERVER=127.0.0.1 POSTGRES_PORT=55432 POSTGRES_DB=synapse_verify \
POSTGRES_USER=app_runtime POSTGRES_PASSWORD=verify_runtime_pass \
APP_RUNTIME_DB_USER=app_runtime APP_RUNTIME_DB_PASSWORD=verify_runtime_pass \
REDIS_URL=redis://127.0.0.1:56379/0 UV_PYTHON=3.14 uv run pytest -v \
  tests/api/routes/test_workspaces.py \
  tests/api/routes/test_dashboard.py \
  tests/modules/items/test_tenant_uow.py \
  tests/platform/test_platform_tenant_scope.py
```

Result: **`10 passed, 3 warnings in 12.11s`** (exit code `0`).
Includes `test_real_pg_dual_scope_rls_enforced_under_app_runtime`, which explicitly asserts `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user` equals `(False, False)` and verifies 0 rows without `app.workspace_id`, strict isolation across 2 workspaces in Tenant 1, and strict isolation against Tenant 2.

---

### 2.6 Independent Code Audit & Adversarial Live Probes under `app_runtime` — **PASS**

In addition to auditing `apps/api/app/api/deps.py`, `apps/api/app/api/routes/workspaces.py`, `apps/api/app/api/routes/login.py`, `apps/api/app/api/routes/users.py`, `apps/api/app/api/routes/dashboard.py`, `apps/api/app/api/routes/permissions.py`, `apps/api/app/main.py`, `apps/api/app/platform/workspace_uow.py`, `apps/api/app/platform/tenant_uow.py`, `apps/api/app/platform/bootstrap_rbac.py`, and `apps/api/app/modules/items/{routes.py,infrastructure/tenant_uow.py}`, the verifier ran 5 adversarial probes directly against `TestClient(app)` + PostgreSQL 17 as `app_runtime`:

1. **Tenant Suspension & Removal → Immediate Workspace Revocation + No Auto-Restore on Rejoin**:
   - **Code**: `deps.py` (`get_current_workspace_context`, lines 226–264) checks `get_active_tenant_membership` (`403 MEMBERSHIP_INACTIVE`) and `WorkspaceMembership.status == ACTIVE` (`403 WORKSPACE_MEMBERSHIP_REQUIRED`) on every request without async cache lag. `users.py` calls `revoke_user_workspace_memberships` on `PATCH /users/{id}` `is_active=False` (`SUSPENDED`, lines 1129–1136), `DELETE /users/{id}` (`REMOVED`, lines 1200–1205), and `POST /users/{id}/anonymize` (`REMOVED`, lines 1274–1279).
   - **Tests + Live Probe**: `test_tenant_suspension_revokes_workspace_access_and_rejoin_does_not_auto_restore` passed for direct `TenantMembership.is_active=False` and `PATCH /users/{id}` suspend/reactivate. Independent `PROBE_3_DELETE_REJOIN_NO_AUTO_RESTORE_OK` additionally exercised `DELETE /api/v1/users/{id}` for a multi-tenant user, confirmed `WorkspaceMembership.status == REMOVED`, reactivated `TenantMembership`, re-authenticated into default tenant, and confirmed `GET /api/v1/items` still returned `403 WORKSPACE_MEMBERSHIP_REQUIRED`.
2. **Last Active Owner Protection, Ownership Transfer & Role Boundaries**:
   - **Code & Tests**: `workspaces.py` lines 562–582 (`PUT /workspaces/{id}/members/{uid}`) and 654–667 (`DELETE /workspaces/{id}/members/{uid}`) block demoting, suspending, or removing the last active owner with `409 LAST_OWNER_REQUIRED`. `POST /workspaces/{id}/transfer-ownership` (lines 676–746) atomically promotes target active workspace+tenant member to `owner` and demotes previous owner to `admin`. Superuser is denied non-member workspace access (`403 WORKSPACE_MEMBERSHIP_REQUIRED`).
   - **Live Probe (`PROBE_5_ADMIN_PRIVILEGE_BOUNDARY_OK`)**: Confirmed workspace `admin` receives `403 USER_FORBIDDEN` when attempting to demote an owner, remove an owner, self-promote to `owner`, or call `/transfer-ownership`.
3. **`items` Dual-Scope Isolation, `viewer` 403, `archived` 409 & DB-Level Enforcement**:
   - **Tests**: `test_items_are_isolated_between_workspaces_in_same_tenant`, `test_items_are_isolated_between_tenants`, `test_items_viewer_is_read_only_and_archived_workspace_blocks_writes`, `test_items_tenant_uow_enforces_read_write_and_bulk_boundaries`, and `test_real_pg_dual_scope_rls_enforced_under_app_runtime` all passed.
   - **Live Probes**:
     - `PROBE_2_CROSS_TENANT_404_OK`: Passing Tenant B's `workspace_id` in `X-Workspace-ID` on `GET /api/v1/items` or path on `GET /api/v1/workspaces/{other_ws_id}` returned `404 WORKSPACE_NOT_FOUND` (no cross-tenant existence leak).
     - `PROBE_4_RLS_WITH_CHECK_AND_COMPOSITE_FK_OK`: Direct SQL `INSERT INTO items.item` under `app_runtime` with mismatched `workspace_id` failed with PostgreSQL `row-level security policy` violation (`WITH CHECK`); direct SQL `INSERT` with `(other_tenant_ws_id, DEFAULT_TENANT_ID)` even with matching GUC failed with `fk_items_item_workspace_tenant` composite FK violation.

---

## 3. Wave 1 UX Contract Gaps (G1–G10) Audit Checklist

| Gap ID | Requirement | Status | Concrete Evidence |
| --- | --- | --- | --- |
| **G1** | `400 AUTH_MFA_REQUIRED` returns short-lived single-use `details.mfa_challenge_token`, skips slider re-check on Step 2; math-captcha failure does not consume valid slider token | **PASS** | `login.py` lines 374–422, 1449–1497, 1548–1612; verified in `test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10` (Step 1 issues token, Step 2 succeeds without `captcha_verification`, replay returns `400 AUTH_SLIDER_CAPTCHA_INVALID`; math threshold failure preserves slider token for reuse) |
| **G2** | Public `GET /api/v1/login/config` returning `{slider_captcha_enabled, math_captcha_enabled, registration_enabled, emails_enabled, mfa_enabled, default_tenant_code}` | **PASS** | `login.py` lines 1062–1071; exact 6-key response verified in `test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10` |
| **G3** | `HTTP 401` (`code: AUTH_TOKEN_INVALID`) for invalid/expired JWT or revoked `UserSession` | **PASS** | `deps.py` lines 74–79, 90–95, 112–117, 138–156; `main.py` lines 27, 40; verified for bad JWT and post-logout revoked session (`401 AUTH_TOKEN_INVALID`) |
| **G4** | Idempotent `POST /api/v1/login/logout` (`204`) revoking active `UserSession` | **PASS** | `login.py` lines 1074–1106; verified two consecutive `POST /login/logout` calls return `204` and subsequent `GET /users/me` returns `401 AUTH_TOKEN_INVALID` |
| **G5** | `dashboard.py` scopes user counts to `TenantMembership.tenant_id == current_tenant.tenant_id`, removes dummy `"暂无数据"` slice, exposes Workspace summary metrics (`member_count`, `item_count`, `my_role`, `status`) | **PASS** | `dashboard.py` lines 237–258, 177–221 (no `"暂无数据"` dummy slice); `workspaces.py` lines 180–205 (`WorkspacePublic` includes `my_role`, `member_count`, `item_count`, `status`); verified in `test_default_workspace_seeded_for_default_and_new_tenants` & `test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10` |
| **G6** | Register Workspace error codes in `main.py` | **PASS** | `main.py` lines 85, 95–101 map `MEMBERSHIP_INACTIVE`, `WORKSPACE_CONTEXT_REQUIRED`, `CONTEXT_MISMATCH`, `WORKSPACE_MEMBERSHIP_REQUIRED`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_INACTIVE`, `LAST_OWNER_REQUIRED`, `SLUG_CONFLICT` |
| **G7** | Consistent `mobile` support with uniqueness check in `UserUpdateMe` | **PASS** | `identity_models.py` lines 117–120 (`mobile: str \| None`), `users.py` lines 398–411; verified `200` update and `409 USER_MOBILE_CONFLICT` |
| **G8** | Canonical React menu `route_path` values in seeded menus + standardized `GET /api/v1/permissions/me` | **PASS** | DB `menu` table + `PROBE_1_MENUS_PERMS_OK` confirmed `/dashboard`, `/profile` (`is_visible=f`), `/workspaces`, `/system/*`, `/tenants/*`, `/infra/*`, `/logs/*`, `/w/:workspaceId/items` (43 visible menu paths) and `GET /api/v1/permissions/me` (103 permission codes) |
| **G9** | Map `AUTH_CURRENT_PASSWORD_INVALID` and `AUTH_PASSWORD_UNCHANGED` in `main.py` | **PASS** | `main.py` lines 57–58; verified `400 AUTH_CURRENT_PASSWORD_INVALID` and `400 AUTH_PASSWORD_UNCHANGED` in `test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10` |
| **G10** | Guard `settings.emails_enabled` in `recover_password` to return `503 EMAIL_DELIVERY_UNAVAILABLE` | **PASS** | `login.py` lines 1827–1831; `main.py` line 59; verified `503 EMAIL_DELIVERY_UNAVAILABLE` when `SMTP_HOST` is `None` |

---

## 4. Non-Blocking Observations

1. **Manifest CLI eager `Settings()` validation**: Running `python -m app.modules.generate_manifest` without a `.env` file or the 5 required settings env vars fails at module import time because `app.modules.items.routes` transitively imports `app.core.config.settings`. Supplying placeholder env vars resolves it cleanly, as does running with `.env`. If offline/env-free CI manifest generation is desired later, consider lazy settings access or default fallback in the CLI wrapper.
2. **Workspace `item_count` RBAC nuance**: In `apps/api/app/api/routes/workspaces.py` (`_count_workspace_items`, lines 145–170), `item_count` checks module entitlement (`evaluate_module_access(..., "items").allowed`) and queries `items.item` inside `WorkspaceUnitOfWork(tenant_id, workspace_id)`, but does not check whether the caller also holds `business:item:list` or apply owner data-scope filtering. It never leaks cross-tenant or cross-workspace data (caller must be an active member of that workspace), though Wave 1.4/2 UX should be aware it represents total workspace item count when `items` is enabled.
3. **Global `User.is_active=False` scope in `PATCH /users/{user_id}`**: `apps/api/app/api/routes/users.py` lines 1129–1136 revokes workspace memberships in `tenant_context.tenant_id` (`SUSPENDED`) when deactivating a user. Because `User.is_active` is global, all logins/sessions are blocked while inactive, but if a multi-tenant user is deactivated by Tenant A and later reactivated globally, their workspace memberships in Tenant B would remain `active` (Tenant A's remain `suspended` and are not auto-restored).

---

## 5. Explicit Limitations & Pending Verifications

- **Simulated / Mocked External Services (NOT verified with real credentials)**:
  - **Email / SMTP**: Password recovery SMTP failure path (`503 EMAIL_DELIVERY_UNAVAILABLE`) was verified via `patch("app.core.config.settings.SMTP_HOST", None)`; real SMTP/Mailpit delivery was not exercised in this backend-only run.
  - **SMS, Social Login, Enterprise OIDC**: Covered only by unit/mocked tests; real SMS gateway, social OAuth2 provider, and real Enterprise OIDC IdP credentials remain **pending real-credential verification**.
  - **Object Storage (S3/MinIO)**: Local storage only; real S3/MinIO upload/presigned-URL verification remains **pending**.
- **Slider Captcha in Broad Suite**: `tests/conftest.py` sets `LOGIN_SLIDER_CAPTCHA_ENABLED = False` by default across the suite; slider captcha + G1 MFA challenge handoff was explicitly exercised with `patch("app.core.config.settings.LOGIN_SLIDER_CAPTCHA_ENABLED", True)` inside `test_workspaces.py`.
- **Out of Scope for This Report**:
  - **Wave 1.4 Frontend** (including **G11** React `SliderCaptchaModal` coordinate normalization, TanStack Router/Query cache isolation, and mobile/a11y checks) is verified separately.
  - **Workers (`outbox-worker`, `schedule-worker`) live container execution** and **Wave 2–4 UI/end-to-end integration** were not verified in this backend-focused run.

---

## 6. Post-Verification Cleanup

- Removed temporary Docker containers `synapse-verify-pg17` and `synapse-verify-redis8` (`docker ps -a` empty).
- Removed temporary manifest outputs `/tmp/verify-items-manifest.json` and `/tmp/verify-base-manifest.json`.
- Confirmed `git status --short apps/api editions THIRD_PARTY_NOTICES.md docker-compose.yml` is completely clean (zero product files modified by verifier).
