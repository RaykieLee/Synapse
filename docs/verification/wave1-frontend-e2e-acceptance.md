# Wave 1.4 Frontend & Wave 1 Full-Stack E2E Independent Verification Report

- **Branch**: `feat/fast-vben-platform`
- **Verified Commit**: `5a49922` (`feat(web): refactor React frontend to Fast-Vben modular architecture and Wave 1 flows (W1.4)`)
- **Verification Date**: `2026-12-05`
- **Role**: Independent Verifier (zero product code modified)
- **Overall Verdict**: **PASS WITH NOTES** (All static/codegen/unit checks, all 8 Run A full-stack E2E flows, and Run B `SliderCaptchaModal` UI render checks passed against real PostgreSQL 17 + Redis 8 + FastAPI + Vite + headless Chromium; 1 medium fresh-seed UX/entitlement mismatch and 3 low operational notes documented below for follow-up)

---

## 1. Static, Codegen & Unit Suite Verification

All checks were executed from `/home/antigravity/RaykieLee/Synapse`.

| # | Check | Command | Exit Code | Evidence |
|---|-------|---------|-----------|----------|
| 1.1 | OpenAPI Codegen & Drift Check | `node scripts/generate-openapi.mjs --edition items && git status -s && git diff --stat` | `0` | Printed `Generated OpenAPI types and manifest for edition "items" (modules: platform, items)`. `git status -s` and `git diff --stat` were completely empty (zero diff drift). |
| 1.2 | Generated Files & Registry Verification | `ls -la apps/web/src/api/generated/ apps/web/src/modules/ apps/web/src/modules/items/api/generated/` | `0` | Verified existence of `apps/web/src/api/generated/{index.ts,openapi.ts}` (`openapi.ts` 58,216 B), `apps/web/src/modules/items/api/generated/{index.ts,openapi.ts}` (`openapi.ts` 1,603 B), `apps/web/src/modules/build-manifest.ts` (`edition: "items"`, `modules: [platform, items]`, `manifest_digest: "sha256:ccb13b60..."`), and `apps/web/src/modules/registry.ts` (`activeEdition = "items"`, `enabledModuleCodes = ["platform","items"]`). |
| 1.3 | Zero `erp` / `agentscope` Leakage | `grep -rniE '\b(erp\|agentscope)\b' apps/web/src` and `grep -rniE 'agentscope\|\/erp\|erp_\|erp-\|erpModule\|erp_module' apps/web/src` | `0` | `ZERO_MATCHES` and `ZERO_SUBSTRING_MATCHES` across `apps/web/src`. |
| 1.4 | Frontend TypeScript & Production Build | `pnpm --dir apps/web build` (`tsc -b && vite build`) | `0` | `tsc -b` passed cleanly; Vite v8.0.8 transformed 2,212 modules and built production bundle in `1.86s`. |
| 1.5 | Frontend ESLint | `pnpm --dir apps/web lint` (`eslint .`) | `0` | `0 errors, 13 warnings` (all 13 are `react-refresh/only-export-components` on route/helper files; see Note N2). |
| 1.6 | Frontend Unit Tests | `pnpm --dir apps/web test` (`vitest run`) | `0` | **5 test files / 20 tests passed** in `6.76s`: `core-isolation.test.ts` (7), `sorting.test.ts` (4), `slider-crypto.test.ts` (3), `menu-tree.test.ts` (3), `manifest-compatibility.test.ts` (3). |

---

## 2. Full-Stack E2E Environment Setup

- **PostgreSQL 17**: Isolated temporary container `synapse-w1-e2e-pg` (`postgres:17`) on `127.0.0.1:15432`, DB `synapse_e2e`.
- **Redis 8**: Isolated temporary container `synapse-w1-e2e-redis` (`redis:8-alpine`) on `127.0.0.1:16379`.
- **Prestart (`apps/api/scripts/prestart.sh`)**:
  - Executed with `APP_EDITION=items`, `POSTGRES_USER=postgres`, `APP_RUNTIME_DB_USER=app_runtime`, `REDIS_URL=redis://127.0.0.1:16379/0`.
  - Applied all `platform` migrations up to head `d8f2b6a4c1e9` (`Add Workspace aggregate root, WorkspaceMembership, RLS, and template workspace seed flag`) and all `items` migrations up to head `items_add_workspace_scope` (`Upgrade items.item to Workspace dual-scope with composite FK and dual-scope RLS`).
  - Provisioned non-superuser role `app_runtime` and ran `python -m app.initial_data` through `app_runtime`.
- **FastAPI Backend**: Started via `uvicorn app.main:app --host 127.0.0.1 --port 18000` using non-superuser `POSTGRES_USER=app_runtime`, `APP_EDITION=items`, `BUILD_MANIFEST_PATH=/home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json`, and no `SMTP_HOST` (`emails_enabled=false`).
- **Vite Frontend**: Started via `VITE_API_PROXY_TARGET=http://127.0.0.1:18000 pnpm --dir apps/web exec vite --host 127.0.0.1 --port 15173 --strictPort` with `/api` proxied to FastAPI.
- **Browser**: Headless Chromium (`/opt/ms-playwright/chromium-1255/chrome-linux64/chrome`) driven by Playwright `1.59.1`.

---

## 3. Run A E2E Results (`LOGIN_SLIDER_CAPTCHA_ENABLED=false`)

Verified `GET http://127.0.0.1:15173/api/v1/login/config` returned:
```json
{"slider_captcha_enabled":false,"math_captcha_enabled":true,"registration_enabled":false,"emails_enabled":false,"mfa_enabled":true,"default_tenant_code":"default"}
```

| # | Scenario | Status | Concrete Evidence |
|---|----------|--------|-------------------|
| A1 | Unauthenticated redirects & public auth pages | **PASS** | `/` redirected to `http://127.0.0.1:15173/auth/login?redirect=%2F`; `/sign-in` redirected to `http://127.0.0.1:15173/auth/login`. `GET /api/v1/login/config` returned `200` with `registration_enabled: false`, `emails_enabled: false`. `/auth/register` hid the registration form (`#reg-tenant-name` count = `0`) and rendered `"自助注册已关闭 \| 当前平台已关闭自助组织注册，请联系系统管理员为您开通账号。"`. `/auth/forgot-password` rendered `[role="alert"]` `"当前环境未启用邮件发送服务，无法自助找回密码，请联系组织管理员协助重置。"` and disabled the submit button (`disabled=true`). |
| A2 | Real login (`default` / `admin@example.com` / `changethis`) -> `/dashboard` | **PASS** | `POST /api/v1/login/access-token` returned `200` (`tenant_id: "00000000-0000-4000-8000-000000000001"`). Landed on `/dashboard` with **0 console errors** and **0 page errors**. Real DB analytics from `GET /api/v1/dashboard/analytics` rendered verbatim (`user_total: 1`, `login_total: 1` on initial clean login / `4` after probes, `file_total: 0`, `operation_total: 0`/`2`), matching `psql` counts (`users = 1`). Active Workspace summary displayed `默认空间` (`f9edb182-0d0e-480e-bc3e-8bd76ce71cb2`). No manifest mismatch banner appeared. |
| A3 | Dynamic backend sidebar & `/w/$workspaceId/items` via `WorkspaceGuard` | **PASS** *(see Finding F1)* | Before entitlement grant on fresh DB, `GET /api/v1/menus/me` returned `42` menus (omitting `/w/:workspaceId/items`), `GET /api/v1/permissions/me` returned `99` permissions, and `GET /api/v1/items` returned `403 TENANT_MODULE_ENTITLEMENT_REQUIRED` (see Finding F1). After granting `items` on default `standard` plan (`00000000-0000-4000-8000-000000001001`) via official superuser endpoint `PUT /api/v1/platform/modules/plans/{planId}/items` (`{"is_enabled": true}`), `GET /api/v1/menus/me` returned `43` menus including `/w/:workspaceId/items`. Sidebar Active Workspace group rendered `业务示例 Items -> /w/f9edb182-0d0e-480e-bc3e-8bd76ce71cb2/items`, and expanding `系统管理` rendered all 20 canonical backend routes (`/system/users`, `/system/roles`, `/system/menus`, ..., `/system/message-center/mail/logs`). Navigating to `/w/f9edb182-0d0e-480e-bc3e-8bd76ce71cb2/items` sent `GET /api/v1/items` with header `X-Workspace-ID: f9edb182-0d0e-480e-bc3e-8bd76ce71cb2`, received `200`, and rendered the real DB-seeded item `"Default Workspace Alpha Item"`. |
| A4 | Workspace Switcher, Recovery (`404`), and Archived Read-Only Banner | **PASS** | Created second active workspace `研发空间二号` (`a4de59a7-5da6-427c-9d64-4894bc5cbd4b`) with isolated item `"Second Workspace Beta Item"`, and archived workspace `已归档历史空间` (`60f90f76-2983-487b-bf44-d57da8d314db`). Switching via Workspace Switcher updated URL to `/w/a4de59a7-5da6-427c-9d64-4894bc5cbd4b/items`, sent `X-Workspace-ID: a4de59a7-5da6-427c-9d64-4894bc5cbd4b`, showed `"Second Workspace Beta Item"` while hiding ws1's item (`count = 0`), and announced `"已切换至协作空间：研发空间二号"` via `[role="status"][aria-live="polite"]`. Visiting nonexistent UUID `/w/00000000-0000-4000-8000-000000000099/items` received `404 WORKSPACE_NOT_FOUND`, rendered non-leaking recovery card (`"协作空间不存在或不可访问 \| 该协作空间不存在、已被移除或不在当前所选组织下。 \| 选择其他协作空间 \| 默认空间 \| 研发空间二号"`), kept the URL unchanged, and did not auto-redirect after 1.5s. Visiting archived workspace `/w/60f90f76-2983-487b-bf44-d57da8d314db/items` displayed `[role="status"]` banner `"当前协作空间已归档，仅支持只读浏览，写入操作已被服务端禁止。"`. |
| A5 | Tenant Switcher & JWT Rotation | **PASS** | Created second tenant `Acme E2E Corp` (`code: "acme-e2e"`, `id: "cac45736-71ba-479f-907d-b387dad2646f"`) via `POST /api/v1/tenants` (which auto-provisioned superuser membership & default workspace `48e24844-a011-4313-a2a5-4e31b72ced55`). Switching from `/w/f9edb182-0d0e-480e-bc3e-8bd76ce71cb2/items` to `Acme E2E Corp` triggered `POST /api/v1/tenants/switch` -> `200`, rotated the JWT (`rotatedToken !== initialToken`), updated `tenant_id` to `cac45736-71ba-479f-907d-b387dad2646f`, navigated to `/dashboard`, rendered `Acme E2E Corp`, and announced `"已切换至组织：Acme E2E Corp"` via `[role="status"][aria-live="polite"]`. |
| A6 | Profile & Security (`/profile`) | **PASS** | Updated `full_name` to `"Wave1 Verifier Admin"` (`PATCH /api/v1/users/me` -> `200`) and verified persistence across full `page.reload()`. Opened MFA tab and triggered Setup Step 1 (`POST /api/v1/users/me/mfa/setup` -> `200`): verified local `<svg>` QR rendered (`qrcode` package), displayed 32-char secret matched API response, and **0 external network requests** were issued during MFA setup. On Password tab, submitting wrong current password triggered `PATCH /api/v1/users/me/password` -> `400 AUTH_CURRENT_PASSWORD_INVALID`, setting `aria-invalid="true"` on `#current-password` and displaying inline error `"Incorrect password"`. |
| A7 | Sign Out & Revoked JWT Enforcement | **PASS** | Confirmed Sign Out modal triggered `POST /api/v1/login/logout` -> `204`, cleared session, and redirected to `http://127.0.0.1:15173/auth/login`. Replaying the revoked Bearer JWT against `GET /api/v1/users/me` returned `401 AUTH_TOKEN_INVALID`. |
| A8 | `390×844` Mobile Viewport & `zh-CN` / `en-US` Toggle | **PASS** | Verified zero horizontal overflow (`scrollWidth <= 390`, exact `scrollWidth: 390, clientWidth: 390`) on `/auth/login`, `/dashboard`, and `/profile`. Clicking the header `LanguageSwitch` toggled `/dashboard` heading cleanly between `"工作台概览"` (`zh-CN`) and `"Dashboard"` (`en-US`) and back to `"工作台概览"`. |

**Runtime Error Check (Run A)**:
- Uncaught page errors (`pageerror`): **0**
- Unexpected console errors: **0** (only expected browser network-error log lines for the deliberate negative tests: `404` on nonexistent workspace UUID and `400` on wrong current password).

---

## 4. Run B E2E Results (`LOGIN_SLIDER_CAPTCHA_ENABLED=true` — UI Render Check ONLY)

Restarted FastAPI with `LOGIN_SLIDER_CAPTCHA_ENABLED=true` (all other settings identical). **No puzzle solving, coordinate calculation, or dragging was attempted.**

| Check | Status | Concrete Evidence |
|-------|--------|-------------------|
| `GET /api/v1/login/config` | **PASS** | Returned `200` with `{"slider_captcha_enabled":true,"math_captcha_enabled":true,"registration_enabled":false,"emails_enabled":false,"mfa_enabled":true,"default_tenant_code":"default"}`. |
| Click Sign In -> `SliderCaptchaModal` + `POST /api/v1/system/captcha/get` | **PASS** | Modal `[role="dialog"]` opened; `POST /api/v1/system/captcha/get` returned `200` with `repCode: "0000"` (`imageWidth: 400`, `imageHeight: 200`, `pieceWidth: 52`). |
| Background & Jigsaw Images Rendered | **PASS** | Both `data:image/png;base64,...` `<img>` elements decoded cleanly: background `naturalWidth=400, naturalHeight=200`; jigsaw piece `naturalWidth=52, naturalHeight=52`. |
| Keyboard Accessibility (`role="slider"`) | **PASS** | Slider thumb exposed `role="slider"`, `tabindex="0"`, `aria-label="安全验证滑块"`, `aria-valuemin="0"`, `aria-valuemax="311"`, `aria-valuenow="0"`, `aria-disabled="false"`. |
| Console / Page Errors | **PASS** | `consoleErrors: []`, `pageErrors: []`. |

> **CAPTCHA Verification Boundary**: Per strict verification rules, automated drag-solving of the live slider CAPTCHA was NOT performed. AES-ECB point encryption, scaled coordinate normalization, and verification token construction are covered by `apps/web/src/modules/platform/__tests__/slider-crypto.test.ts` (3/3 unit tests passed) and backend slider tests (`apps/api/tests/api/routes/test_login.py`). End-to-end human drag-solve remains **pending manual user verification**.

---

## 5. Findings & Operational Notes

### Finding F1 (Medium — Fresh-Seed `items` Plan Entitlement vs Dashboard CTA)
- **Observation**: On a freshly migrated and seeded `APP_EDITION=items` database (`apps/api/scripts/prestart.sh`), `apps/api/app/platform/bootstrap.py` does not seed a `TenantPlanModule(plan_id=standard, module_code="items", is_enabled=True)` record (unlike `apps/api/tests/conftest.py:ensure_test_items_entitlement` used in pytest).
- **Reproduction**:
  1. Run `prestart.sh` on a clean Postgres 17 DB with `APP_EDITION=items`.
  2. Log in as `admin@example.com` and view `/dashboard`.
  3. Notice `/api/v1/menus/me` omits `/w/:workspaceId/items` (42 menus) and `/api/v1/workspaces/{id}` returns `item_count: null`, **but** `DashboardPage` (`apps/web/src/modules/platform/dashboard/dashboard-page.tsx:52-54`) still renders the "Open Items" button (`canOpenItems` checks `isModuleEnabled('items') && hasPermission(permissions, 'business:item:list', Boolean(user?.is_superuser))` without checking tenant entitlement).
  4. Clicking "Open Items" navigates to `/w/<defaultWsId>/items`, where `GET /api/v1/items?page=1&page_size=20` returns `403 {"code":"TENANT_MODULE_ENTITLEMENT_REQUIRED","message":"Tenant module entitlement is required","details":{}}` and displays a destructive error banner.
- **Recommended Follow-Up (for developer)**: Either (a) seed `items` entitlement on the default `standard` plan during `bootstrap.py` when `items` is bundled in the edition, and/or (b) gate `DashboardPage`'s `canOpenItems` CTA on actual tenant entitlement (e.g., `workspaceSummaryQuery.data.item_count !== null` or presence of `/w/:workspaceId/items` in `menus`), matching how `/api/v1/menus/me` already hides un-entitled module entries.

### Note N2 (Low — ESLint Warnings)
- `pnpm --dir apps/web lint` passed with 0 errors and 13 `react-refresh/only-export-components` warnings (`icon-map.tsx`, `workspace-guard.tsx`, and 11 TanStack Router route files). Non-blocking; can be silenced or split in a future hygiene pass.

### Note N3 (Low — Google Fonts in `apps/web/index.html`)
- `apps/web/index.html:56-59` loads `Inter` and `Manrope` from `https://fonts.googleapis.com` / `https://fonts.gstatic.com`. MFA QR generation (`POST /users/me/mfa/setup`) made **0** external requests as required, using local SVG generation via `qrcode`. For strictly air-gapped intranet deployments, self-hosting fonts is recommended in a later wave.

### Note N4 (Low — Prestart vs Committed Build Manifest Digest)
- Running `prestart.sh` without `BUILD_MANIFEST_PATH` sets `ModuleRegistry.manifest_digest` to a dynamically computed digest for current git HEAD (`5a49922`), whereas `artifacts/items/build-manifest.json` and `apps/web/src/modules/build-manifest.ts` record the committed artifact digest (`809cc0ca`, `sha256:ccb13b60...`). Starting the API with `BUILD_MANIFEST_PATH=artifacts/items/build-manifest.json` aligned runtime `/api/v1/platform/modules/manifest` with `build-manifest.ts` cleanly.

---

## 6. Explicit Limitations & Pending Real-Credential / Manual Checks

- **Slider CAPTCHA Human Drag-Solve**: Verified via unit tests (`slider-crypto.test.ts` + backend `test_login.py`) and Run B modal/image/a11y render check; live human drag-solve is **pending manual user verification**.
- **SMTP Email Delivery / Password Reset Link**: Verified `emails_enabled=false` disabled UI state in `/auth/forgot-password`; real SMTP (or Mailpit) password recovery token email delivery and `/auth/reset-password` completion remain **pending real-credential / Mailpit verification**.
- **SMS Self-Service Registration**: Verified `registration_enabled=false` disabled UI state in `/auth/register`; real SMS channel delivery and self-service tenant registration remain **pending real-credential / simulated-SMS verification**.
- **MFA TOTP Steps 2–3 & Login Challenge**: Verified Step 1 (`POST /users/me/mfa/setup` local QR SVG + secret) live against real backend; completing TOTP verification with an authenticator app, downloading recovery codes, and completing the MFA login step remain **pending manual verification**.
- **Enterprise OIDC / S3 Storage**: Out of Wave 1.4 scope; real IdP and S3 credentials remain **pending**.

---

## 7. Cleanup Verification

- Stopped temporary FastAPI (Run A & Run B) and Vite dev server processes.
- Removed temporary Docker containers `synapse-w1-e2e-pg` and `synapse-w1-e2e-redis`.
- Deleted temporary scratch Playwright scripts.
- Verified no verification ports (`15173`, `18000`, `15432`, `16379`) remain open and `git status` is clean except for this report file (`docs/verification/wave1-frontend-e2e-acceptance.md`).
