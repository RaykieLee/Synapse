# W2.1 UX & Frontend/Backend Contract Specification: Tenant Governance Suite

> **Branch**: `feat/fast-vben-platform`  
> **Scope**: Wave 2.1 ONLY — Tenants Management (`/tenants/list`), Tenant Plans (`/tenants/plans`), Tenant Initialization Templates (`/tenants/templates`), and Platform Module Governance (`/tenants/modules`).  
> **Authorities**: `docs/tenancy-contract.md`, `docs/tenant-optimization-principles-and-gap-review.md` (§2, §3, §7), `apps/api/app/api/routes/{tenants,modules,menus}.py`, `apps/api/app/platform/bootstrap_navigation.py`, `apps/api/app/main.py`.  
> **Reviewer**: Independent UX Reviewer (`ux-reviewer`, 2026-12-05)

---

## 1. Information Architecture, Canonical Routes & Scope Boundaries

| Menu Hierarchy | Canonical `route_path` | `route_name` | i18n Key | Icon | Page Permission Code | Backend Guard |
| --- | --- | --- | --- | --- | --- | --- |
| Directory: Tenant Center | `/tenants` *(redirect → `/tenants/list`)* | `Tenants` | `menu.systemTenantCenter` | `lucide:building` | *(directory)* | Pruned if 0 children |
| 1. Tenants Management | `/tenants/list` | `SystemTenants` | `menu.systemTenants` | `lucide:building-2` | `platform:tenant:list` | `get_current_active_superuser` |
| 2. Tenant Plans | `/tenants/plans` | `SystemTenantPlans` | `menu.systemTenantPlans` | `lucide:package` | `platform:plan:list` | `get_current_active_superuser` |
| 3. Init Templates | `/tenants/templates` | `SystemTenantTemplates` | `menu.systemTenantTemplates` | `lucide:layout-template` | `platform:template:list` | `get_current_active_superuser` |
| 4. Module Governance *(G1)* | `/tenants/modules` | `SystemModules` | `menu.systemModules` | `lucide:blocks` | `platform:module:list` | `get_current_active_superuser` |

### Scope Rules & Query Keys
- All four pages operate in **Platform Governance Scope** (`is_superuser = true`). They do NOT send `X-Workspace-ID`, and **Platform directory visibility does NOT grant Workspace membership or business data access** (`docs/tenancy-contract.md` §1 Invariant 4). Display a persistent Platform Governance scope pill + reminder caption.
- Non-superusers visiting `/tenants/*` render a calm **403 Platform Superuser Required** screen without issuing privileged API calls.
- Query keys use `synapseQueryKey(actorId, 'global', 'tenant', 'platform-*', ...)`. Mutations affecting menus or module access (`sync-menus`, global module state, plan entitlements, overrides, tenant preferences) MUST also invalidate the current actor's `menus`, `permissions`, and `workspaces` queries so the sidebar & dashboard stay live.

---

## 2. Core User Flows & Interaction States

Shared across all 4 pages: URL-backed filters/pagination (`validateSearch`, filter changes reset `page=1`), skeleton loading, distinguished empty states (0 records vs 0 filter matches + Reset), out-of-range page recovery, dirty-form close guard, and pending submit lock (`aria-busy="true"`).

### 2.1 Tenants Management (`/tenants/list`)
- **Filters**: `keyword` (debounced 300ms, SQL LIKE escaped per G7), `lifecycle_status` (`all|trial|formal|frozen|expired|archived`), `plan_id`, `expiring_in_days` (`7|30|90`, mutually exclusive with `expires_before`), collapsible More Filters (`initialization_template_id`, `owner_name`, `customer_source`, `expires_before` UTC ISO).
- **Columns**: Tenant (`name`, `code`, `"Default"` badge via `is_default` G4), Lifecycle Status (non-color icon+label badge + `frozen_reason`), Plan & Seats (`plan_name`, `current_account_count`), Service Period (`trial_ends_at`/`service_expires_at` + `<=30d` warning chip), Contact/Owner, Actions (**Usage**, **Edit**, **Lifecycle**, **Sync Menus**, **Module Overrides** → `/tenants/modules?tenant_id={id}`).
- **Default Tenant Protection**: Usage & Module Overrides allowed; Edit, Lifecycle, Sync Menus disabled with lock tooltip.
- **Create / Edit Tenant Drawer**:
  - Core identity (`name`, `code`, `description`), Plan & Init Template (create-only; shows `seed_default_workspace` preview), Lifecycle dates (create allows `formal|trial` with required `trial_ends_at > effective_at`; Edit **never** sends raw `lifecycle_status` or `is_active` per G9), optional Initial Admin (`username`+`password` pair), collapsible Commercial & Contact profile.
  - On Edit plan change: prompt to immediately run **Sync Tenant Menus**.
- **Lifecycle Dialogs (`POST /tenants/{id}/lifecycle`)**:
  - Only valid transitions for current effective status: `trial` (Convert/Renew/Freeze/Archive), `formal` (Renew/Freeze/Archive), `expired` (Renew/Freeze/Archive), `frozen` (Unfreeze if not expired else prompt Renew first / Renew / Archive), `archived` (terminal, disabled).
  - **Freeze**: requires `frozen_reason`, warns of immediate session revocation & Workspace access termination; if `tenant.id === currentTenantId`, warns self-session revocation and redirects to `/auth/login?reason=session_expired` on success.
  - **Unfreeze**: notes individually revoked tenant/workspace memberships are NOT auto-restored.
  - **Archive**: irreversible type-to-confirm `tenant.code` gate.
- **Tenant Usage Drawer (`GET /tenants/{id}/usage`)**: Quota meters (`role="progressbar"`, Normal / `>=80%` Warning / `>=100%` Exceeded / Unlimited) for Members, File Assets, and human-formatted Storage bytes.

### 2.2 Tenant Plans (`/tenants/plans`)
- **Filters**: `keyword`, `is_active`, `published` (`0=Draft`/`1=Published`), `type` (`0=Standard`/`1=Custom`).
- **Default Plan Asymmetric Protection**: Edit, Assign Menus (`PUT`), and Delete are locked (`TENANT_DEFAULT_PLAN_PROTECTED`); View Menus (read-only), Module Entitlements (`PUT /platform/modules/plans/{id}/{code}`), and Sync Plan Menus remain enabled.
- **Create / Edit Plan Drawer**: Quotas (`max_members`, `max_file_assets`, `max_storage_bytes` with MB/GB unit selector, empty → explicit `null` for Unlimited), status/published/default switches.
- **Menu Tree Assignment Drawer (`GET/PUT /tenants/plans/{id}/menus`)**: Excludes `platform:*` nodes & empty directories, tri-state parent checkboxes (`aria-checked="mixed"`), read-only when `is_default`, post-save prompt to run **Sync Plan Menus**.
- **Sync Plan Menus (`POST /tenants/plans/{id}/sync-menus`)**: Partial-success result banner showing exact `success_count / skipped_count / failed_count` (never hiding partial failures behind an unqualified success toast).
- **Plan Module Entitlements Drawer (`GET/PUT /platform/modules/plans/{plan_id}/{module_code}`, G2)**: `platform` locked as Core Required; business modules (`items`) toggleable with immediate cache invalidation.

### 2.3 Tenant Initialization Templates (`/tenants/templates`)
- **Filters**: `keyword`, `is_active`.
- **Table & Drawer**: Highlights **`seed_default_workspace`** switch prominently (default `true`, explains auto-creating default workspace `slug="default"` with initial admin as `owner`), `root_department_code`/`name`, plus the 7 platform seed switches with Select All / Clear All.
- **Default Template Protection**: Fields & seed toggles ARE editable on the default template; `is_default` switch, `is_active` switch, and Delete are locked.

### 2.4 Platform Module Governance (`/tenants/modules`)
- Collapsible 4-layer access-precedence guide: `Manifest → Global Registry → Tenant Entitlement (Active Override > Plan) → Tenant Preference`.
- **Tab 1 — Module Registry (`GET/PATCH /platform/modules`)**: Shows version, `desired_state`, `observed_state`, revisions, copyable `manifest_digest`, `health_details`; Change Desired State dialog (disabled for `platform`) with `reason` input and 503 impact warning.
- **Tab 2 — Tenant Entitlements, Preferences & Overrides (URL `?tab=&tenant_id=`, G3)**:
  - Searchable Tenant Selector combobox (`GET /tenants?keyword=...`).
  - **Effective Access Matrix** (`GET /platform/modules/tenants/{tenant_id}`): Module, Global State, Plan Entitlement, Active Override, Tenant Preference switch (`PUT /platform/modules/tenants/{tenant_id}/{code}` — enabling disabled with hint when contract entitlement is `false`), Effective Result (`Allowed` vs blocked code).
  - **Contract Overrides Panel** (`GET/POST/DELETE /platform/modules/tenants/{tenant_id}/overrides...`): Lists Active/Scheduled/Expired overrides with Revoke/Delete confirmation (`204`), plus Create Override dialog (`module_code`, `effect: grant|revoke`, optional UTC `starts_at`/`ends_at` validated `ends_at > starts_at`, required `reason`).

---

## 3. Mobile (`390px`), Accessibility & Error Handling

- Zero horizontal overflow at `390px`: `< md` renders stacked summary cards; full-width drawers with sticky headers/footers; `>= 44×44px` touch targets; keyboard-accessible dialogs, comboboxes, and tri-state menu trees; `role="progressbar"` quota meters; `role="alert"` inline errors (no duplicate form toasts) + polite `aria-live`; non-color status badges; complete `zh-CN` / `en-US` parity.
- Branch on stable backend `code`s (`TENANT_CODE_CONFLICT`, `TENANT_PLAN_CODE_CONFLICT`, `TENANT_TEMPLATE_CODE_CONFLICT`, `USER_EMAIL_CONFLICT`, `TENANT_DEFAULT_PROTECTED`, `TENANT_DEFAULT_PLAN_PROTECTED`, `TENANT_TEMPLATE_DEFAULT_PROTECTED`, `TENANT_PLAN_IN_USE`, `TENANT_TEMPLATE_IN_USE`, `PLATFORM_MODULE_REQUIRED`, `TENANT_MODULE_ENTITLEMENT_REQUIRED`, `MODULE_OVERRIDE_TIME_INVALID`, `422 VALIDATION_ERROR`).

---

## 4. Backend/Frontend Contract Gaps to Resolve in W2.1

| ID | Priority | Resolution |
| --- | --- | --- |
| **G1** | **P0** | Seed `/tenants/modules` (`SystemModules`, `menu.systemModules`, `platform:module:list` + button codes) under `tenant_center` in `bootstrap_navigation.py` and add `menu.systemModules` to `i18n.ts`. |
| **G2** | **P0** | Add `GET /api/v1/platform/modules/plans/{plan_id}` returning `list[TenantPlanModulePublic]` (and `enabled_modules: list[str]` on `TenantPlanPublic`). |
| **G3** | **P0** | Add `GET /api/v1/platform/modules/tenants/{tenant_id}` (effective access snapshot per module), `GET /api/v1/platform/modules/tenants/{tenant_id}/overrides`, `DELETE /api/v1/platform/modules/tenants/{tenant_id}/overrides/{override_id}` (`204` + audit + cache bump), and return full `TenantModuleEntitlementOverridePublic` from `POST`. |
| **G4** | **P1** | Add `is_default: bool = False` to `TenantPublic` (`tenant.id == DEFAULT_TENANT_ID`). |
| **G5** | **P1** | Disclose creator enrollment clearly in Create Tenant UI (and keep existing Wave 1 E2E tenant-switch compatibility intact). |
| **G6** | **P1** | Register stable W2.1 error codes in `apps/api/app/main.py` (`TENANT_PLAN_CODE_CONFLICT`, `TENANT_PLAN_IN_USE`, `TENANT_PLAN_NOT_FOUND`, `TENANT_PLAN_DISABLED`, `TENANT_TEMPLATE_CODE_CONFLICT`, `TENANT_TEMPLATE_IN_USE`, `TENANT_TEMPLATE_NOT_FOUND`, `TENANT_TEMPLATE_DEFAULT_PROTECTED`, `TENANT_ADMIN_CREDENTIALS_INCOMPLETE`, `TENANT_LIFECYCLE_INVALID`, `TENANT_PLAN_MENU_FORBIDDEN`, `MODULE_OVERRIDE_TIME_INVALID`, `"Tenant administrator email already exists"` → `USER_EMAIL_CONFLICT`). |
| **G7** | **P1** | Escape SQL LIKE wildcards (`%`, `_`, `\`) across `/tenants`, `/tenants/plans`, `/tenants/templates` filters. |
| **G8** | **P1** | Align `GET /tenants?is_active=` filter with effective lifecycle status (and UI filters primarily by `lifecycle_status`). |
| **G9** | **P1** | Edit Tenant form never sends `lifecycle_status` or `is_active` (always routes transitions through `POST /tenants/{id}/lifecycle`). |
| **G10** | **P2** | Optional `failed_tenant_codes` / `skipped_tenant_codes` on `TenantMenuSyncResult` (backward-compatible default `[]`). |
