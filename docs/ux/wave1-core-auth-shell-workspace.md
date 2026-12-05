# Wave 1 UX & Frontend/Backend Contract Specification: Core Auth, App Shell, Dual Switcher, Profile/MFA & Dashboard

> **Branch**: `feat/fast-vben-platform`  
> **Scope**: Wave 1 ONLY (`W1.3` Workspace backend + `W1.4` React modular shell, Auth, Profile/Security/MFA, Dashboard)  
> **Authority**: Identity, isolation, and error-envelope rules follow `docs/tenancy-contract.md` and `docs/tenant-optimization-principles-and-gap-review.md` (§2, §3, §7).  
> **Reviewer**: Independent UX Reviewer (`ux-reviewer`, 2026-12-04)

---

## 1. Information Architecture & Scope Boundaries

Wave 1 establishes **three independent, non-transitively-derived scopes** in the React (`TanStack Router` + `TanStack Query` + `Shadcn/Radix` + `Tailwind v4`) frontend:

| Scope Layer | Route Prefix(es) | Source of Truth | Context Header / Token |
| --- | --- | --- | --- |
| **Unauthenticated Auth** | `/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password` | Public `/api/v1/login/*`, `/password-recovery/*`, `/reset-password` | None |
| **Global Account (User-private)** | `/profile` (tabs: Profile, Password, MFA) | `GET/PATCH /api/v1/users/me`, `/users/me/password`, `/users/me/mfa/*` | `Authorization: Bearer <jwt>` |
| **Tenant Scope (Platform)** | `/dashboard`, `/system/*`, `/tenants/*`, `/workspaces/*`, `/infra/*`, `/logs/*`, `/integrations/*` | JWT `tenant_id` claim + `GET /api/v1/tenants/me`, `/menus/me`, `/permissions/me`, `/dashboard/analytics` | `Authorization: Bearer <jwt>` |
| **Workspace Scope (Business Modules)** | `/w/$workspaceId`, `/w/$workspaceId/items` (Wave 1/3 sample), future `/w/$workspaceId/*` | Active Tenant's `GET /api/v1/workspaces` + `GET /api/v1/workspaces/{workspace_id}` | `Authorization: Bearer <jwt>` + `X-Workspace-ID: <workspace_uuid>` |

### Navigation & Scope Invariants
1. **Default Authenticated Landing**: `/` redirects to `/dashboard`. Never auto-redirect into an arbitrary Workspace on login; `/dashboard` is a stable Tenant + active-Workspace home.
2. **Legacy Route Cleanup**: Remove old Synapse mock/Clerk/AgentScope routes from formal navigation. Redirect legacy `/sign-in` → `/auth/login` and `/settings*` → `/profile` (or drop `/settings*` cleanly once links are updated).
3. **No Implicit Cross-Layer Navigation**:
   - Being `is_superuser=true` grants Platform directory menus (`platform:*`), **not** automatic membership in any Workspace.
   - Being a Workspace `owner` grants Workspace management inside `/w/$workspaceId/*`, **not** Tenant admin menus (`/system/*`).
4. **Module Edition Gating**: Frontend registers modules via `src/modules/build-manifest.ts` (`platform` + `items`; no `erp`). Routes and dynamic menu items belonging to modules absent from the active edition are never rendered.

---

## 2. Auth Flows & Interaction States

### 2.1 Login (`/auth/login`)

**Fields & Defaults**
- **Tenant Code** (`tenant_code`): Optional text input (default placeholder `default`; normalized lowercase trimmed). Empty submits `undefined` (backend falls back to user's default active tenant).
- **Email** (`username` in `application/x-www-form-urlencoded`): Required, `type="email"`, `autoComplete="username"`. Optional "Remember email" stores email only in `localStorage` (never password).
- **Password** (`password`): Required, show/hide toggle (`aria-pressed`), `autoComplete="current-password"`.

**Stepwise Interaction Flow**
1. **Idle / Validation**: Client-side Zod validation; submit button disabled + spinner + `aria-busy="true"` during request.
2. **Slider Captcha Modal** (when `slider_captcha_enabled === true` from `/login/config`):
   - Clicking "Sign in" opens a Radix `Dialog` (`SliderCaptchaModal`) calling `POST /api/v1/system/captcha/get` (`{ captchaType: "blockPuzzle" }`).
   - States: `loading`, `ready`, `verifying`, `failed` (shake + error + auto-refresh after 600ms), `expired` (180s TTL + Refresh button), `unavailable` (Retry).
   - On drag release / keyboard Enter, encrypt `{ x, y: 5 }` using AES-ECB with `secretKey` (`x = (dragOffsetPx / renderedImageWidth) * 310`), call `POST /api/v1/system/captcha/check`.
   - On `repCode === "0000"`, encrypt `"{token}---{pointJson}"` → `captcha_verification`, close modal, submit `POST /api/v1/login/access-token`.
3. **Math Captcha Fallback (after threshold `LOGIN_CAPTCHA_THRESHOLD = 3`)**:
   - Triggered on `400 AUTH_CAPTCHA_REQUIRED` or `400 AUTH_CAPTCHA_INVALID`.
   - Fetch `GET /api/v1/login/captcha?username=<email>`, render inline math challenge row, focus input, submit `captcha_id` + `captcha_code`. Changing `username` clears stale `captcha_id`.
4. **MFA TOTP / Recovery Code Step**:
   - Triggered on `400 AUTH_MFA_REQUIRED` (returning `details.mfa_challenge_token` per G1).
   - Transition login card in-place to 6-digit TOTP input with toggle to alphanumeric recovery code mode ("Each recovery code can only be used once.") and "Back to sign in" button.
   - `400 AUTH_MFA_INVALID`: Stay on MFA step, clear & focus code input, show inline error.
   - `400 AUTH_MFA_SETUP_INVALID`: Blocking alert explaining administrator reset is required.
5. **Post-Login Success**:
   - Store `access_token` + `tenant_id`, clear prior actor caches, hydrate `/users/me`, `/tenants/me`, `/menus/me`, `/permissions/me`, `/workspaces`, `/platform/modules/manifest`.
   - Navigate to validated relative `redirect` param (rejecting `//`, `\`, `/auth/*`) or `/dashboard`.

### 2.2 Forgot Password (`/auth/forgot-password`) & Reset Password (`/auth/reset-password`)
- **Forgot Password**: Email input → `POST /api/v1/password-recovery/{email}`. Neutral anti-enumeration confirmation on `200` with 60s resend cooldown. When `emails_enabled === false` or `503 EMAIL_DELIVERY_UNAVAILABLE`, show explicit notice and disable submit.
- **Reset Password (`/auth/reset-password?token=...`)**: Missing token renders immediate invalid-link card. Form validates `new_password` (8–128) + `confirm_password`, calls `POST /api/v1/reset-password`, clears local session on `200`, maps invalid/expired token (`400`) and inactive user (`403 USER_INACTIVE`).

### 2.3 Registration Toggle (`/auth/register`)
- Driven by `GET /api/v1/login/config` (`registration_enabled`).
- When disabled: hide registration CTA on `/auth/login`; direct `/auth/register` shows disabled notice (no submittable form).
- When enabled: `tenant_name`, `tenant_code`, `full_name`, `email`, `mobile`, `sms_code` (with 60s resend countdown + local-dev `debug_code` hint when present), `password`, `confirm_password`. Map `409` conflicts to offending inputs.

### 2.4 Session Expiration (`401`) & Rate-Limit (`429`)
- **401 (`AUTH_TOKEN_INVALID`, plus defensive fallback for legacy `403 AUTH_TOKEN_INVALID`)**: Single-flight guard, clear token + actor TanStack Query cache, redirect `/auth/login?redirect=...&reason=session_expired`.
- **429 (`AUTH_RATE_LIMITED` / `AUTH_SMS_RESEND_LIMITED` / `AUTH_SMS_RATE_LIMITED`)**: Assertive inline `role="alert"` + cooldown timer on submit/send button.

---

## 3. App Shell, Dynamic Menus, Dual Switcher & Workspace Recovery

### 3.1 Layout Structure
- **Sidebar**: Stacked **Dual Switcher** (Tenant primary + Workspace secondary) in header → Dynamic menu tree (Tenant Platform menus + contextual Active Workspace section e.g. `/w/$workspaceId/items`) → Account footer (`Profile`, `Security & MFA`, `Sign out` calling `POST /api/v1/login/logout`).
- **Top Bar**: Mobile sidebar trigger (`< md`), scope-aware breadcrumbs, language switch (`zh-CN` / `en-US`), theme switch.
- **Edition Manifest Mismatch Banner**: Below header, above `<main>`.

### 3.2 Dynamic Backend Menus & Permission Codes
- Query `GET /api/v1/menus/me` and `GET /api/v1/permissions/me` keyed by `['synapse', actorId, tenantId, 'tenant', ...]`.
- Filter `is_active && is_visible && type !== 'button'`, build tree by `parent_id`, sort by `sort ASC, created_at ASC`, prune empty directories, filter by `build-manifest.ts`, resolve `lucide:*` icons and i18n keys.
- States: `loading` (skeleton rows, never unauthorized fallback), `error` (inline retry + keep `/dashboard` & `/profile` reachable), `empty` (`/dashboard` + subtle caption).

### 3.3 Dual Switcher (Tenant Switcher + Workspace Switcher)
- **Tenant Switcher** (`GET /api/v1/tenants/me`, `POST /api/v1/tenants/switch`):
  - Active memberships selectable; inactive/frozen/expired/archived shown muted (`aria-disabled="true"`) with reason badge.
  - On switch success: store new JWT + `tenant_id`, cancel & purge `['synapse', actorId, oldTenantId]` caches, reset `workspaceId` (verify recent workspace against freshly fetched `/workspaces`), refetch user/menus/permissions/workspaces, navigate to `/dashboard`, announce via polite `aria-live`.
  - Partial success (switch succeeded, secondary fetch failed): keep new token/tenant and show retryable inline error (never revert to revoked token).
- **Workspace Switcher** (`GET /api/v1/workspaces`):
  - Lists active memberships in current tenant (`is_default` & role pill); archived workspaces shown under separate `"Archived (Read-only)"` group for authorized `owner|admin`.
  - On switch: update `workspaceId`, persist `synapse:recent-workspace:${actorId}:${tenantId}`, purge `['synapse', actorId, tenantId, oldWorkspaceId]` caches; navigate detail `/w/$old/items/$id` → `/w/$new/items` (never carry detail IDs across workspaces), list `/w/$old/items` → `/w/$new/items`, keep `/dashboard` or `/system/*` in place and refresh workspace widgets.

### 3.4 Edition `build-manifest.ts` Mismatch Banner
- Compare `GET /api/v1/platform/modules/manifest` against compiled `src/modules/build-manifest.ts`.
- Critical mismatch (`platform_contract_version`, `edition`, or missing required module): `role="alert"` banner + **"Reload app"** CTA + collapsible technical details.
- Soft drift (`manifest_digest` / `openapi_sha256` only): dismissible `role="status"` banner + Reload CTA.

### 3.5 Workspace Inaccessible / Archived / Revoked-Membership Recovery
- `403 WORKSPACE_MEMBERSHIP_REQUIRED` / `403 MEMBERSHIP_INACTIVE` → `access_revoked`: Keep URL, hide data, purge workspace cache & matching recent entry, invalidate `/workspaces`, do NOT auto-switch. Actions: Choose another workspace, Go to Dashboard.
- `404 WORKSPACE_NOT_FOUND` → `resource_unavailable`: Same non-leaking copy for nonexistent & cross-tenant; never echo unauthorized names/IDs.
- `409 WORKSPACE_INACTIVE` → Archived Read-Only Banner (if read succeeds) or `workspace_inactive` recovery; concurrent write rolls back optimistic UI & preserves draft.
- `400 WORKSPACE_CONTEXT_REQUIRED` / `400 CONTEXT_MISMATCH` → `context_invalid` recovery; never guess workspace ID.
- `5xx` / Network → `context_unverified`: Retryable inline state; do NOT wipe recent workspace.

---

## 4. Profile & Security Settings (`/profile`)

Top scope badge: **"Global Account"** (applies across all organizations & workspaces).

1. **Profile Tab**: `GET/PATCH /api/v1/users/me` (`full_name`, `email`, plus `mobile` if added to `UserUpdateMe` per G7); `409 USER_EMAIL_CONFLICT` / `USER_MOBILE_CONFLICT` mapped inline; dirty-form guard.
2. **Password Tab**: `PATCH /api/v1/users/me/password` (`current_password`, `new_password` 8–128, `confirm_password`); pre-submit warning that all active sessions will be revoked; maps `AUTH_CURRENT_PASSWORD_INVALID` & `AUTH_PASSWORD_UNCHANGED` inline; redirects to `/auth/login?reason=password_changed` on `200`.
3. **MFA Tab**: `GET /api/v1/users/me/mfa`, `POST /setup`, `POST /enable`, `POST /disable`:
   - Handles server disabled (`404 AUTH_MFA_DISABLED`), not enabled, pending setup, enabled (with `recovery_codes_remaining` low/zero warnings).
   - 3-step Setup Dialog: Step 1 local QR code SVG/Canvas + copyable secret; Step 2 6-digit TOTP verify; Step 3 one-time 10 recovery codes grid + Copy All + Download `.txt` + close-confirmation gate ("I have saved my recovery codes").
   - Disable Dialog requires both `current_password` and current 6-digit TOTP `code`.

---

## 5. Dashboard (`/dashboard`)

Zero hardcoded template numbers. Two independent TanStack Queries for partial-failure isolation:
1. **Context Header + Active Workspace Summary**: Displays active Tenant + active Workspace (`name`, `status`, `my_role`, `member_count`, `item_count` when `items` enabled & permitted, CTA to `/w/$workspaceId/items`); explicit empty state when 0 workspaces or none selected.
2. **Tenant Analytics** (`GET /api/v1/dashboard/analytics`, gated by `dashboard:view`): 4 responsive KPI cards (Tenant Members scoped strictly to current Tenant, Successful Logins, Files, Operations) + real-data activity charts with explicit empty-chart state when all values are `0`. If lacking `dashboard:view`, omit analytics query and show calm scoped permission note.

---

## 6. Mobile (390px) & Accessibility

- Zero horizontal overflow at `390px`; `>= 44×44px` touch targets; slider puzzle scales to `min(calc(100vw - 2rem), 360px)` with `touch-action: none` and Pointer Events + `x = (dragOffsetPx / renderedImageWidth) * 310`.
- Keyboard slider support (`role="slider"`, `ArrowLeft/Right`, `Shift+Arrow`, `Enter/Space`); Radix focus trap & restoration; single `role="alert"` announcement (no duplicate toast for form alerts); polite `aria-live` for switches & copies; non-color status badges; `zh-CN` / `en-US` copy parity.

---

## 7. Backend/Frontend Contract Gaps to Resolve in W1.3 Before W1.4

| ID | Resolution Required in W1.3 |
| --- | --- |
| **G1** | Return short-lived single-use `mfa_challenge_token` in `details.mfa_challenge_token` on `400 AUTH_MFA_REQUIRED`, skipping slider re-validation when a valid `mfa_challenge_token` is submitted; avoid consuming valid slider token before math-captcha threshold failure. |
| **G2** | Add public `GET /api/v1/login/config` returning `{ slider_captcha_enabled, math_captcha_enabled, registration_enabled, emails_enabled, mfa_enabled, default_tenant_code }`. |
| **G3** | Return `HTTP 401` (`code: AUTH_TOKEN_INVALID`) in `deps.py` for invalid/expired JWT or revoked `UserSession` (frontend defensively handles both `401` and `403 AUTH_TOKEN_INVALID`). |
| **G4** | Add `POST /api/v1/login/logout` (idempotent `204`) revoking the active `UserSession`. |
| **G5** | Fix `dashboard.py` to scope user counts via `TenantMembership.tenant_id == current_tenant.tenant_id` (eliminating cross-tenant count leak), remove hardcoded `"暂无数据"` dummy pie slice, and expose Workspace summary metrics (`member_count`, `item_count`, `my_role`, `status`). |
| **G6** | Register Workspace error codes in `main.py` (`WORKSPACE_CONTEXT_REQUIRED`, `CONTEXT_MISMATCH`, `WORKSPACE_MEMBERSHIP_REQUIRED`, `MEMBERSHIP_INACTIVE`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_INACTIVE`, `LAST_OWNER_REQUIRED`). |
| **G7** | Support optional `mobile` update (with uniqueness check) in `UserUpdateMe` or keep `mobile`/`avatar_url` explicitly read-only (resolve consistently between backend schema and Profile form). |
| **G8** | Align seeded menu `route_path` values in `bootstrap_navigation.py` with React canonical paths (`/dashboard`, `/profile`, `/system/*`, `/tenants/*`, `/workspaces/*`, `/infra/*`, `/logs/*`, `/w/:workspaceId/items`) and standardize on `GET /api/v1/permissions/me`. |
| **G9** | Map `AUTH_CURRENT_PASSWORD_INVALID` and `AUTH_PASSWORD_UNCHANGED` in `main.py` `ERROR_CODE_BY_MESSAGE`. |
| **G10** | Guard `settings.emails_enabled` in `recover_password` to return `503 EMAIL_DELIVERY_UNAVAILABLE` instead of `500`. |
| **G11** | Enforce `x = (dragOffsetPx / renderedImageWidth) * 310`, `y = 5` in React `SliderCaptchaModal`. |
