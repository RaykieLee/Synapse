# W2.2 Workspace Management & Wave 1 Finding F1 Independent Verification Report

- **Date**: 2026-12-05
- **Branch**: `feat/fast-vben-platform`
- **Verified Commits**:
  - `11edb8a` (`fix(wave1): gate dashboard items CTA on entitlement and seed default items plan entitlement`) — Finding F1 fix
  - `28b2218` (`feat(workspaces): implement W2.2 workspace & membership management`) — W2.2 backend G1–G5 & frontend UI
- **Verifier Role**: Independent Verifier (read-only code audit + repeatable runtime/E2E verification; zero product code files edited)
- **Overall Verdict**:
  - **Wave 1 Finding F1 Re-Verification**: **PASS**
  - **W2.2 Backend Contracts (G1–G5 & Workspace/RLS)**: **PASS**
  - **W2.2 Frontend & Full Acceptance**: **FAIL** — 4 reproducible frontend UX/interaction bugs (`F-W22-1`..`F-W22-4`) and 1 stale build-manifest drift issue (`F-W22-5`) require developer fix and re-verification.

---

## 1. Test Environment & Verification Scope

- **Database**: Disposable Docker `postgres:17` (`127.0.0.1:25432`) with two separate databases (`synapse_w2_2_verify` for fresh cold-start & Playwright E2E; `synapse_w2_2_pytest` for pytest).
- **Cache / Rate-Limit**: Disposable Docker `redis:8-alpine` (`127.0.0.1:26379`, DB `/0` for live server, DB `/1` for pytest).
- **Backend API Server**: FastAPI (`uvicorn app.main:app` on `127.0.0.1:28000`) connected strictly as non-superuser PostgreSQL role `app_runtime` (`rolsuper=f, rolbypassrls=f`), `APP_EDITION=items`, `LOGIN_SLIDER_CAPTCHA_ENABLED=false` (to exercise authenticated workspace flows cleanly).
- **Frontend Dev Server**: Vite (`vite --host 127.0.0.1 --port 25173`, `VITE_API_PROXY_TARGET=http://127.0.0.1:28000`).
- **Browser**: Headless Chromium (`/opt/ms-playwright/chromium-1255/chrome-linux64/chrome`) via Playwright `1.59.1`.
- **Simulated / Excluded Scope**: No real SMTP/SMS/OIDC/S3 credentials used (not part of W2.2); Slider CAPTCHA disabled in runtime E2E (`LOGIN_SLIDER_CAPTCHA_ENABLED=false`).

---

## 2. Wave 1 Finding F1 Re-Verification — **PASS**

| Check ID | Scope | Status | Concrete Evidence |
| --- | --- | --- | --- |
| `F1-DB-SEED` | Fresh `prestart.sh` seed on empty PG 17 DB | **PASS** | Ran `bash scripts/prestart.sh` on fresh `synapse_w2_2_verify` (without `BUILD_MANIFEST_PATH`; see `F-W22-5`). `psql` query `SELECT tp.code, tpm.module_code, tpm.is_enabled FROM tenantplan tp LEFT JOIN tenantplanmodule tpm ON tpm.plan_id = tp.id;` returned `standard \| items \| t`. |
| `F1-SEED` | Dashboard "Open Items" CTA works on fresh seed without 403 | **PASS** | Logged in as `admin@example.com` on `/auth/login`. `GET /api/v1/workspaces/{defaultWsId}` returned `200` with `item_count: 0`, `active_owner_count: 1`. On `/dashboard`, clicked `"进入 Items 示例"` CTA -> navigated to `/w/25aee215-d1b0-4559-b067-2024fc54eae6/items` and `GET /api/v1/items?page=1&page_size=20` returned `200 OK` (no `403`). |
| `F1-GATED` | Absent entitlement (`item_count === null`) hides Dashboard CTA | **PASS** | Executed `PUT /api/v1/platform/modules/plans/{standardPlanId}/items` with `{"is_enabled": false}` -> `200`. `GET /api/v1/workspaces/{defaultWsId}` returned `item_count: null`. Reloaded `/dashboard`: `Open Items` link count = `0`, `Items` count card hidden (`itemsStatVisible: false`). Re-enabled entitlement afterwards. |
| `F1-PYTEST` | Bootstrap entitlement preservation test | **PASS** | `tests/api/routes/test_workspaces.py::test_bootstrap_default_plan_items_entitlement_and_workspace_item_count` passed under both `postgres` and `app_runtime`. |

---

## 3. Static Checks, Build & Unit / Backend Test Suites

| Check | Command (Cwd) | Result | Concrete Evidence |
| --- | --- | --- | --- |
| Backend Lint | `.venv/bin/ruff check .` (`apps/api`) | **PASS** | `All checks passed!` (exit `0`). |
| Frontend Build | `pnpm --dir apps/web build` | **PASS** | `tsc -b && vite build` transformed 2227 modules, `✓ built in 1.95s` (exit `0`). |
| Frontend Lint | `pnpm --dir apps/web lint` | **PASS** (warnings) | `eslint .` exited `0`: `0 errors, 15 warnings` (all `react-refresh/only-export-components`, including new routes `workspaces/index.tsx` and `workspaces/$workspaceId/members.tsx`). |
| Frontend Unit Tests | `pnpm --dir apps/web test -- --run` | **PASS** | `vitest run`: `6 passed` files, `31 passed` tests (`workspace-management.test.ts` 11/11, `core-isolation.test.ts` 7/7, `sorting.test.ts` 4/4, `slider-crypto.test.ts` 3/3, `manifest-compatibility.test.ts` 3/3, `menu-tree.test.ts` 3/3). |
| i18n Key Parity Scan | Node AST/regex check on `apps/web/src/lib/i18n.ts` | **PASS** | `416` total keys / `416` bilingual pairs (`164` W2.2 `workspaces.*` + `shell.manageWorkspaces` keys); `0` missing static `t()` keys across `workspaces/`, `dual-switcher.tsx`, `app-shell.tsx`, and `dashboard-page.tsx`. |
| W2.2 + Wave 1 Backend Pytest (15 files) | `.venv/bin/pytest -v ...` (`apps/api` on `synapse_w2_2_pytest`) | **PASS** | `162 passed, 38 warnings in 94.90s` (`test_workspaces.py`, `test_items.py`, `test_rbac.py`, `test_dashboard.py`, `test_login.py`, `test_users.py`, `test_tenants.py`, `test_modules.py`, `test_tenant_uow.py`, `test_migrations.py`, `test_manifest.py`, `test_bootstrap.py`, `test_platform_tenant_scope.py`, `test_import_boundaries.py`, `test_module_boundaries.py`). See Note `N-W22-3` for bare full-repo `pytest` run. |
| `app_runtime` Non-Superuser Pytest | `POSTGRES_USER=app_runtime ... .venv/bin/pytest -v tests/api/routes/test_workspaces.py` | **PASS** | `7 passed, 4 warnings in 15.25s`, including `test_real_pg_dual_scope_rls_enforced_under_app_runtime` (`rolsuper=False, rolbypassrls=False`) and `test_workspace_w2_2_gaps_g1_to_g5`. |

---

## 4. Backend G1–G5 & Workspace API Contracts (Live HTTP via `uvicorn` + `app_runtime`) — **PASS**

Executed live HTTP probes against `http://127.0.0.1:28000/api/v1` using real tenant users (`owner`, `admin`, `member`, `viewer`, `candidate`, `inactiveTmUser`, and cross-tenant `outsider`):

| Check ID | Contract Verified | Status | Concrete HTTP / DB Evidence |
| --- | --- | --- | --- |
| `API-G1` | `GET /api/v1/workspaces/{id}/member-candidates` | **PASS** (see Note `N-W22-1`) | Keyword search (`?keyword=...`) returned matching active tenant members (`candidateCount: 5`); excluded `inactiveTmUser` (`TenantMembership.is_active=false`) and `outsider` (different tenant). Annotated existing workspace members with `existing_role` & `existing_status` (`{"role": "admin", "status": "active"}`) per UX spec §2.3 & §5 G1. Accessible to `owner` and `admin` without `system:user:list`; returned `403 USER_FORBIDDEN` for `viewer`. |
| `API-G2` | `active_owner_count` accuracy | **PASS** | `POST /workspaces` returned `active_owner_count: 1`; promoting `admin` to `owner` updated `GET /workspaces/{id}` to `active_owner_count: 2`; demoting back to `admin` returned `active_owner_count: 1`. |
| `API-G3` & `LAST_OWNER` | Mapped error codes & last-owner protection | **PASS** | Last active owner demote/suspend/delete all returned `409 LAST_OWNER_REQUIRED`; `DELETE /members/{nonMemberId}` returned `404 WORKSPACE_MEMBER_NOT_FOUND`; self-transfer returned `400 WORKSPACE_TRANSFER_SELF_NOT_ALLOWED`; transfer to non-member returned `400 WORKSPACE_MEMBER_NOT_ACTIVE`. |
| `API-G4` | `409 TARGET_TENANT_MEMBERSHIP_INACTIVE` | **PASS** | `PUT /workspaces/{id}/members/{inactiveTmUser.id}` and `POST /workspaces/{id}/transfer-ownership` targeting `inactiveTmUser` both returned `409 TARGET_TENANT_MEMBERSHIP_INACTIVE` without revoking actor session. |
| `API-G5` | Whitespace-only `name` rejected `422` with JSON-serializable envelope | **PASS** | `POST /workspaces` (`name: "   \t\n  "`) and `PATCH /workspaces/{id}` (`name: "    "`) both returned HTTP `422` with valid JSON `{"code": "VALIDATION_ERROR", "message": "Request validation failed", "details": {"errors": [...]}}` (no `ValueError` serialization 500). Valid `name: "  Alpha Space ...  "` trimmed cleanly. |
| `API-VIEWER-403` | Viewer read-only enforcement | **PASS** | `viewer` received `200` on `GET /workspaces/{id}` and `GET /workspaces/{id}/members`, and `403 USER_FORBIDDEN` on `PATCH /workspaces/{id}`, `PUT /members/{uid}`, `DELETE /members/{uid}`, `POST /transfer-ownership`, and `GET /member-candidates`. |

---

## 5. Frontend E2E Verification Results (Headless Chromium)

### 5.1 Passing E2E Flows

| Check ID | Flow | Status | Concrete Evidence |
| --- | --- | --- | --- |
| `UI-DUALSWITCHER-LINK` | Desktop `DualSwitcher` "Manage workspaces" link & `/workspaces` breadcrumb | **PASS** | Clicking `切换协作空间` -> `管理协作空间` navigated to `http://127.0.0.1:25173/workspaces` with breadcrumb `"Default Tenant/协作空间"`. |
| `UI-CREATE-WS` | Create workspace dialog | **PASS** | Blank name showed inline `role="alert"`; typing name auto-derived slug (`dirty-check-space`); dirty-close triggered `AlertDialog` (`继续编辑` / `Keep editing`); duplicate slug displayed `409 SLUG_CONFLICT` inline; valid submission with selected icon & description created workspace. |
| `UI-EDIT-ARCHIVE-RESTORE` | Search, Edit, Archive, `Include archived`, Restore | **PASS** | `?keyword=...` filtered list; Edit dialog disabled slug input and renamed workspace; Archive `AlertDialog` locked workspace and hid it from default list; toggling `include_archived` switch ON revealed `已归档 · 只读` badge and `恢复` button; Restore returned workspace to Active. (Clearing filters failed — see `F-W22-1`.) |
| `UI-DEFAULT-ARCHIVE-WARNINGS` | Default + active workspace archive warnings | **PASS** | Opening Archive `AlertDialog` on active default workspace `默认空间` displayed both `defaultWarning` and `activeWarning` alerts before cancelling. |
| `UI-QUICK-ENTER` | Quick Enter from `/workspaces` | **PASS** | Clicking `进入` / `打开` on a workspace row updated active workspace and navigated to `/w/{workspaceId}/items`. |
| `UI-MEMBERS-BREADCRUMB` | `/workspaces/$workspaceId/members` breadcrumb & deep-link | **PASS** | Navigated to `/workspaces/{wsId}/members` both via row link and direct `page.goto` deep-link; breadcrumb rendered `Default Tenant / 协作空间 (link to /workspaces) / {WorkspaceName} / 成员`. |
| `UI-ADD-MEMBER-COMBOBOX` | `AddWorkspaceMemberDialog` & `MemberPickerCombobox` | **PASS** | Searching `inactiveTmUser` showed empty message; searching existing `adminUser` showed `"已是活跃成员（管理员）"` pill; searching `memberUser` and pressing `ArrowDown` + `Enter` selected and added member. |
| `UI-MEMBER-LIFECYCLE` | Suspend, Reactivate, Soft-remove, Removed filter, Re-add | **PASS** | Suspended member via confirmation `AlertDialog`; verified `"已暂停 — 提交将重新激活"` pill in Add Member combobox; reactivated via row button; soft-removed member; switched status filter to `已移除` (`?status=removed`) and re-added via `重新加入`. |
| `UI-G4-INLINE` | Target `409 TARGET_TENANT_MEMBERSHIP_INACTIVE` inline UI error | **PASS** | Selected `candidateUser` in combobox, deactivated `candidateUser`'s `TenantMembership` in DB before submitting: dialog displayed inline `role="alert"` (`没有活跃的组织成员资格...`), and actor remained authenticated on `/workspaces/{wsId}/members`. |
| `UI-TRANSFER-OWNERSHIP` & `UI-TWO-OWNER-SELF-DEMOTE` | Ownership transfer, admin boundary, two-owner self-demotion | **PASS** | Transfer dialog excluded self, required confirmation checkbox, updated actor to `Admin`, hid `转让所有权` button, and hid/disabled Owner actions in table & Add Member dialog (`管理员无权修改所有者角色`). Separately verified promoting 2nd owner (`2 active owners`) unlocks self-demotion confirmation dialog (`确认降级自己的空间角色？`). |
| `UI-I18N-PARITY` | `zh-CN` / `en-US` runtime toggle | **PASS** | Toggled `LanguageSwitch` between `zh-CN` and `en-US` on `/workspaces/$workspaceId/members` and `/workspaces`: headings (`Workspaces` / `协作空间`), `Back to Workspaces`, `Scope boundary`, and breadcrumbs updated cleanly with zero raw `workspaces.*` keys. |
| `UI-MOBILE-390` | `390×844` mobile layout & zero horizontal overflow | **PASS** | Verified `scrollWidth === 390` (`<= 390`) and `dlgRight <= 390` across mobile DualSwitcher dialog (`373.3px`), `/workspaces` stacked cards (`mobileCardButtonHeight: 44px`), Create dialog (`376.5px`), `/workspaces/$id/members`, Add Member dialog + open listbox (`382px`), and Transfer Ownership dialog (`382px`). |
| `UI-SELF-REMOVAL` | Self-removal warning & redirect | **PASS** | Actor (`admin`) clicked `移除` on self row, saw destructive warning (`警告：您正在移除自己...`), confirmed, and was redirected to `/workspaces`. (See Note `N-W22-2` on transient `403` refetch during unmount.) |
| `UI-VIEWER-READONLY` | Viewer read-only UI | **PASS** | Logged in as `viewerUser`: `/workspaces` hid `编辑` and `归档`; `/workspaces/{wsId}/members` hid `添加成员`, `转让所有权`, `暂停`, `移除`, and role selectors. |
| `RUNTIME-CLEAN` | Browser runtime stability | **PASS** | Zero uncaught `pageerror`s and zero HTTP `5xx` responses across the entire Playwright run. |

---

## 6. Findings (Must Fix Before W2.2 Sign-Off)

### Finding F-W22-1 (High — Filter Clearing Broken in Directory & Members Pages via `updateSearch`)
- **Files**:
  - [`workspace-directory-page.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-directory-page.tsx#L161-L171) (lines 161–171, 197, 304, 321, 433)
  - [`workspace-members-page.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-members-page.tsx#L218-L225) (lines 218–225, 251, 670, 794)
- **Root Cause**: `updateSearch` uses `next.keyword !== undefined ? next.keyword : search.keyword` and `next.include_archived !== undefined ? next.include_archived : search.include_archived`. Every clear/reset caller passes `undefined` (`keyword: undefined`, `include_archived: undefined`), so `!== undefined` is `false` and the previous `search.*` URL query parameters are silently preserved.
- **Reproduction & Evidence**:
  1. On `/workspaces`, search `ui-beta-mxa7elil` and toggle `包含已归档空间` ON (`?keyword=ui-beta-mxa7elil&include_archived=true`).
  2. Click the searchbox clear button (`清除搜索`) -> URL stays `?keyword=ui-beta-mxa7elil&include_archived=true`.
  3. Toggle `包含已归档空间` OFF -> URL still stays `?keyword=ui-beta-mxa7elil&include_archived=true` (`filterResetWorked: false`).
  4. Same behavior on `/workspaces/{id}/members` when clicking `清除搜索` (`memUrlAfterClear: .../members?keyword=ws-admin-mxa7elil%40example.com`, `memClearWorked: false`).
- **Expected Fix**: Check property presence (`'keyword' in next`, `'include_archived' in next`, `'status' in next`, `'page' in next`, `'page_size' in next`) or pass explicit `''` / `false` values so clearing a filter removes its query parameter.

### Finding F-W22-2 (Medium — `MemberPickerCombobox` Inline Listbox Collapse Swallows `DialogFooter` Clicks)
- **Files**:
  - [`member-picker-combobox.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/member-picker-combobox.tsx#L66-L77) (lines 66–77, 119–120, 203–208)
  - [`workspace-member-dialogs.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-member-dialogs.tsx#L199-L326) (and `TransferOwnershipDialog` lines 473–590)
- **Root Cause**: The `<div role="listbox">` is rendered in normal flow inside the vertically centered `<DialogContent>` rather than as a positioned overlay (`absolute`), and both dialogs auto-focus `<Input role="combobox">` (`onFocus={() => setOpen(true)}`) on open (`transferAutoOpenedListbox: true`). Clicking any `<DialogFooter>` button (`Cancel` / `Submit`) while the listbox is open triggers `document` `mousedown` -> `setOpen(false)` -> unmounts `[role="listbox"]` -> shrinks dialog height before `mouseup`, moving the button out from under the pointer so `click` never fires.
- **Reproduction & Evidence**:
  - `UI-COMBOBOX-CANCEL-CLICK`: With `[role="listbox"]` open in `AddWorkspaceMemberDialog`, clicking `取消` closed `[role="listbox"]` (`listboxStillOpen: false`) while the dialog stayed open (`closedOnFirstClick: false`). Same occurred on `TransferOwnershipDialog` at `390×844` (`transferAutoOpenedListbox: true`).
- **Expected Fix**: Render `[role="listbox"]` as a positioned dropdown/popover overlay (or reserve space / avoid layout-shifting `<DialogFooter>`) so closing the listbox does not shift footer buttons.

### Finding F-W22-3 (Medium — `Escape` Inside `MemberPickerCombobox` Closes the Entire Parent `Dialog`)
- **File**: [`member-picker-combobox.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/member-picker-combobox.tsx#L111-L115)
- **Root Cause**: `handleKeyDown` only calls `event.stopPropagation()` on the React `SyntheticEvent`, which does not stop Radix `DialogPrimitive.Content`'s native `document` `keydown` (`Escape`) listener.
- **Reproduction & Evidence**:
  - `UI-COMBOBOX-ESCAPE`: With `[role="listbox"]` open in `AddWorkspaceMemberDialog`, pressing `Escape` on `input[role="combobox"]` closed the entire parent `[role="dialog"]` (`dialogStillOpenAfterEsc: false`).
- **Expected Fix**: Call `event.nativeEvent.stopImmediatePropagation()` (or wire `DialogContent` `onEscapeKeyDown`) when `open` is `true` so `Escape` dismisses only the listbox first.

### Finding F-W22-4 (Medium — Mobile `DualSwitcher` "Manage workspaces" Link Leaves Mobile Sidebar Sheet Open)
- **File**: [`dual-switcher.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/shell/dual-switcher.tsx#L342-L355)
- **Root Cause**: `workspaceSwitcherFooter` calls `setWorkspaceOpen(false)` on `<Link to='/workspaces'>`, but never calls `setOpenMobile(false)` from `useSidebar()` (unlike `SidebarNavItem` in [`app-shell.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/shell/app-shell.tsx#L149)).
- **Reproduction & Evidence**:
  - `UI-MOBILE-SWITCHER-DRAWER-CLOSE`: At `390×844`, opening the mobile sidebar -> `Switch workspace` -> clicking `管理协作空间` navigated to `/workspaces`, but `[data-sidebar="sidebar"][data-mobile="true"][data-state="open"]` remained open (`mobileSheetStillOpen: true`) covering the page and marking `<main>` `aria-hidden="true"` until `Escape` was pressed.
- **Expected Fix**: Call `setOpenMobile(false)` when clicking `Manage workspaces` (and when completing mobile tenant/workspace switches) in `DualSwitcher`.

### Finding F-W22-5 (Medium — Stale `artifacts/items/build-manifest.json` & `apps/web/src/modules/build-manifest.ts`)
- **Files**:
  - [`artifacts/items/build-manifest.json`](file:///home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json)
  - [`apps/web/src/modules/build-manifest.ts`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/build-manifest.ts)
  - [`scripts/generate-openapi.mjs`](file:///home/antigravity/RaykieLee/Synapse/scripts/generate-openapi.mjs#L331-L351)
- **Root Cause**: W2.2 (`28b2218`) updated the `platform` OpenAPI surface (`GET /workspaces/{id}/member-candidates`, `active_owner_count`), changing `platform.openapi_sha256` from `sha256:07aefb5...` to `sha256:44d69ea...`. Because `generate-openapi.mjs` skips `generate_manifest` when `artifacts/items/build-manifest.json` already exists, neither `artifacts/items/build-manifest.json` nor `apps/web/src/modules/build-manifest.ts` was updated.
- **Reproduction & Evidence**:
  - Running `apps/api/scripts/prestart.sh` with `BUILD_MANIFEST_PATH=.../artifacts/items/build-manifest.json` failed with `ValueError: Build manifest does not match the current module definitions`.
  - Running FastAPI without `BUILD_MANIFEST_PATH` caused `OBS-MANIFEST` on `/dashboard` (`ManifestMismatchBanner`) to display `"发现新版本部署"` / `"New Deployment Available"` (`soft_drift`).
- **Expected Fix**: Regenerate `artifacts/items/build-manifest.json` (and `base` if tracked) and re-run `node scripts/generate-openapi.mjs --edition items` so committed build manifests match current OpenAPI hashes.

---

## 7. Non-Blocking Notes & Observations

- **Note N-W22-1 (`GET /member-candidates` Existing Workspace Members)**: The verification prompt summarized `member-candidates` as `(search, excludes existing & inactive tenant members)`. The implemented endpoint (`apps/api/app/api/routes/workspaces.py:517-600`) excludes inactive tenant members (`TenantMembership.is_active=false`), inactive users (`User.is_active=false`), and cross-tenant users, while **retaining existing workspace members annotated with `existing_role` and `existing_status`** (`active` / `suspended` / `removed`). This aligns with `docs/ux/w2-2-workspace-management.md` (§2.3 & §5 G1) and `workspace-member-dialogs.tsx:130-141` (`Already active`, `Suspended — will reactivate`, `Previously removed — will re-add` pills). Confirm with product/main agent if existing active members should stay annotated per UX spec.
- **Note N-W22-2 (Self-Removal Cache Purge Refetch Race)**: In `workspace-members-page.tsx:384-392` and `workspace-helpers.ts:355-380`, `purgeSelfRemovedWorkspace` clears `workspace-detail` and awaits `invalidateQueries` before calling `navigate({ to: '/workspaces', replace: true })`. While still mounted, `WorkspaceMembersPage` triggers one `GET /api/v1/workspaces/{id}` returning `403 Forbidden` (observed in uvicorn log line 1737 and 1 console error) right before navigation completes. Navigating first prevents the spurious `403`.
- **Note N-W22-3 (Full Pytest Run Legacy Fixture Gap)**: Running bare `pytest -q` across the whole `tests/` tree hits a pre-existing W1.3 fixture failure in `tests/api/routes/test_master_data_lifecycle.py::test_deleting_user_archives_identity_and_preserves_items` (`NotNullViolation: null value in column "workspace_id" of relation "item"`), which leaves the session-scoped `db` fixture in `PendingRollbackError` for subsequent tests (`31 failed, 205 passed, 9 errors`). All 15 active Wave 1 + W2.2 test files passed (`162 passed`).

---

## 8. Cleanup Verification

- Stopped temporary FastAPI (`uvicorn`) and Vite dev server processes.
- Removed temporary Docker containers `synapse-w2-2-verify-pg` and `synapse-w2-2-verify-redis` (`docker ps -a` empty).
- Deleted scratch Playwright verification scripts (`verify_w2_2.mjs`, `verify_w2_2_extra.mjs`).
- Confirmed no temporary ports (`25173`, `28000`, `25432`, `26379`) remain open and `git status --short` shows zero edits to product implementation code.
