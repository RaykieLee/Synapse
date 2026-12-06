# W2.2 Workspace Management Re-Verification Report (`2e8f278`)

- **Date**: 2026-12-05
- **Branch**: `feat/fast-vben-platform`
- **Verified Commit**: `2e8f278` (`fix(workspaces): resolve W2.2 E2E findings F-W22-1..5 and N-W22-2`)
- **Verifier Role**: Independent Verifier (read-only code audit + repeatable runtime/E2E verification; zero product implementation files edited)
- **Overall Verdict**: **FAIL** (4/5 prior findings `F-W22-1`, `F-W22-2`, `F-W22-4`, `F-W22-5`, Note `N-W22-2`, backend `test_workspaces.py`, build/lint/unit tests, and W2.2 + Wave 1 F1 regressions **PASS**; **`F-W22-3` remains unresolved / reproducible** on both `AddWorkspaceMemberDialog` and `TransferOwnershipDialog` and blocks final sign-off).

---

## 1. Test Environment & Scope

- **PostgreSQL 17**: Disposable Docker container `synapse-w22-reverify-pg` (`postgres:17`, `127.0.0.1:25432`) with two fresh databases: `synapse_reverify` (live runtime/Playwright E2E) and `synapse_reverify_pytest` (`pytest`).
- **Redis 8**: Disposable Docker container `synapse-w22-reverify-redis` (`redis:8-alpine`, `127.0.0.1:26379`, DB `/0` for live API, DB `/1` for pytest).
- **Backend API Server**: FastAPI (`uvicorn app.main:app` on `127.0.0.1:28000`) connected strictly as non-superuser PostgreSQL role `app_runtime` (`rolsuper=f, rolbypassrls=f`), `APP_EDITION=items`, `BUILD_MANIFEST_PATH=/home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json`, `LOGIN_SLIDER_CAPTCHA_ENABLED=false`.
- **Frontend Dev Server**: Vite (`vite --host 127.0.0.1 --port 25173 --strictPort`, `VITE_API_PROXY_TARGET=http://127.0.0.1:28000`).
- **Browser**: Headless Chromium (`/opt/ms-playwright/chromium-1255/chrome-linux64/chrome`) via Playwright on desktop (`1280×800`) and mobile (`390×844`, `hasTouch: true, isMobile: true`).
- **Simulated / Excluded Scope**: Slider CAPTCHA disabled in runtime E2E (`LOGIN_SLIDER_CAPTCHA_ENABLED=false`); no real SMTP/SMS/OIDC/S3 credentials required or tested in W2.2 scope.

---

## 2. Build, Lint, Unit Tests & Manifest Alignment (`F-W22-5`)

| Check | Command (Cwd) | Result | Concrete Evidence |
| --- | --- | --- | --- |
| Frontend Build | `pnpm --dir apps/web build` (repo root) | **PASS** | `tsc -b && vite build` transformed 2227 modules, `✓ built in 2.22s` (exit `0`). |
| Frontend Lint | `pnpm --dir apps/web lint` (repo root) | **PASS** (warnings) | `eslint .` exited `0`: `0 errors, 15 warnings` (all pre-existing `react-refresh/only-export-components`). |
| Frontend Unit Tests | `pnpm --dir apps/web test -- --run` (repo root) | **PASS** | `vitest run`: `6 passed` files, `33 passed` tests (`workspace-management.test.ts` `13/13` passed, including `mergeWorkspacesSearch`, `mergeWorkspaceMembersSearch`, `purgeSelfRemovedWorkspace`, `X-Workspace-ID` target binding, and `G4` error classification). |
| Backend Lint | `.venv/bin/ruff check .` (`apps/api`) | **PASS** | `All checks passed!` (exit `0`). |
| `F-W22-5a` Manifest Load & Digest Parity | `app.modules.manifest.load_manifest_file` + `build_manifest(edition='items')` (`apps/api`) | **PASS** | `load_manifest_file` validated [`artifacts/items/build-manifest.json`](file:///home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json) (`manifest_digest: sha256:3f86900ffe0bdce3fe2506a3f23d5d22f4654f09afc9c54b40c7418d075ba6bc`, `source_revision: 28b22185d61a20f7b2c1694450cedc59e088fbca`), matching [`apps/web/src/modules/build-manifest.ts`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/build-manifest.ts). Both `platform` (`sha256:44d69ea51551d89cdbefffc0fd7a2b0a625bf3f860cb406dfa836d238ef2b52b`, head `d8f2b6a4c1e9`) and `items` (`sha256:9c9be953aa2eaec3d38db828c5272d20ef6284788ce3fd29b672b9e2e79f2bb8`, head `items_add_workspace_scope`) matched `HEAD` (`2e8f278`) 100%. |
| `F-W22-5a` `prestart.sh` & Live `/dashboard` | `BUILD_MANIFEST_PATH=.../artifacts/items/build-manifest.json bash scripts/prestart.sh` + `uvicorn` + Chromium `/dashboard` | **PASS** | `prestart.sh` exited `0` on both fresh PG 17 DBs. `GET /api/v1/platform/modules/manifest` returned `200 OK` with `manifest_digest: sha256:3f86900ffe0bdce3fe2506a3f23d5d22f4654f09afc9c54b40c7418d075ba6bc` and `source_revision: 28b22185d61a20f7b2c1694450cedc59e088fbca`. Live `/dashboard` rendered `driftBannerCount: 0` (`status === 'match'`, no `ManifestMismatchBanner`). |
| `F-W22-5b` `generate-openapi.mjs` Regeneration | Isolated `/tmp/synapse-codegen-verify` with stale `{"edition":"items","manifest_digest":"sha256:stale"}` and `SOURCE_REVISION=28b22185d61a20f7b2c1694450cedc59e088fbca node .../scripts/generate-openapi.mjs --edition items` (omitting `--manifest`) | **PASS** | [`scripts/generate-openapi.mjs`](file:///home/antigravity/RaykieLee/Synapse/scripts/generate-openapi.mjs#L324-L350) regenerated `artifacts/items/build-manifest.json` rather than keeping the stale file (`Generated OpenAPI types and manifest for edition "items" (modules: platform, items)`). `diff -u` against repo `artifacts/items/build-manifest.json` and `apps/web/src/modules/build-manifest.ts` produced zero diff while keeping tracked repo files clean. |

---

## 3. Backend Sanity (`app_runtime` Non-Superuser & PG 17 RLS) — **PASS**

- **Role Verification**: `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime';` returned `app_runtime | f | f`.
- **RLS Verification**: `SELECT schemaname, tablename, rowsecurity, force_rls ...` returned `t | t` for `public.workspace`, `public.workspacemembership`, and `items.item`.
- **Plan Seed Verification**: `SELECT tp.code, tpm.module_code, tpm.is_enabled FROM tenantplan tp LEFT JOIN tenantplanmodule tpm ON tpm.plan_id = tp.id;` returned `standard | items | t`.
- **Test Execution**: `POSTGRES_USER=app_runtime ... .venv/bin/pytest -v tests/api/routes/test_workspaces.py` (`apps/api` against `synapse_reverify_pytest` + Redis `/1`) -> **`7 passed, 3 warnings in 15.41s`**, including `test_real_pg_dual_scope_rls_enforced_under_app_runtime` and `test_workspace_w2_2_gaps_g1_to_g5`.

---

## 4. Prior Findings & Note Re-Verification Matrix (Playwright Chromium)

| Item | Scope & Viewport | Status | Concrete Evidence |
| --- | --- | --- | --- |
| **F-W22-1** | Directory (`/workspaces`) filter clearing (`1280×800`) | **PASS** | With `?keyword=rv-beta-mxa8gt5k&include_archived=true`: clicking `清除搜索` (`Clear search`) dropped `keyword` (`?include_archived=true`) and restored active+archived rows; toggling `包含已归档空间` OFF dropped `include_archived` (`?keyword=rv-beta-mxa8gt5k`); clicking `重置筛选` (`Reset filters`) on empty filtered state cleared all params (`""`) and restored full list; toggling OFF + `清除搜索` when active results exist also produced clean `""` URL. |
| **F-W22-1** | Members (`/workspaces/$workspaceId/members`) filter clearing (`1280×800`) | **PASS** | With `?keyword=rv-admin-...%40example.com&status=removed`: clicking `清除搜索` dropped `keyword` (`?status=removed`); switching status select back to `当前成员（正常/暂停）` (`all`) dropped `status` (`""`) and restored full members list; clicking `重置筛选` from `?keyword=no-such-member-zzz&status=suspended` also produced `""` and restored full members list. |
| **F-W22-2** | `AddWorkspaceMemberDialog` & `TransferOwnershipDialog` (`1280×800` & `390×844`) | **PASS** | On initial mount focus, `[role="listbox"]` remained hidden in both dialogs (`listboxVisibleOnOpen: false`, `transferListboxVisibleOnOpen: false`, `mobileAddListboxOnOpen: false`, `mobileTrListboxOnOpen: false`). Opening `[role="listbox"]` via click rendered an `absolute` overlay without shifting footer (`Submit` vertical delta `<= 2px`). Clicking `<DialogFooter>` `取消` once while `[role="listbox"]` was open closed the dialog on the **first click** across both dialogs on desktop and mobile (`closedOnFirstCancel: true`, `transferClosedOnFirstCancel: true`, `mobileAddClosedFirstClick: true`, `mobileTrClosedFirstClick: true`). Clicking `[role="option"]` selected user cleanly; clicking `保存成员` with `[role="listbox"]` open also succeeded on first click (`submitWithListboxOpenFirstClick: true`). At `390×844`: `scrollWidth === 390`, `Add` dialog `width: 374, x: 8` (`cancelBox` `y: 641, height: 44`), `Transfer` dialog `width: 374, x: 8` (`cancelBox` `y: 635.25, height: 44`), zero clipping or horizontal overflow. |
| **F-W22-3** | `Escape` inside `MemberPickerCombobox` (`1280×800`) | **FAIL** | **Still reproducible on `2e8f278`** in both `AddWorkspaceMemberDialog` (`F-W22-3-ADD-ESCAPE`) and `TransferOwnershipDialog` (`F-W22-3-TRANSFER-ESCAPE`). Pressing `Escape` on `input[role="combobox"]` while `[role="listbox"]` is visible closed **both** `[role="listbox"]` AND the parent `[role="dialog"]` on the first `Escape` (`dialogStillOpenAfterFirstEsc: false`, `transferDialogOpenAfterFirstEsc: false`). See §5 for exact DOM event-order root cause. |
| **F-W22-4** | Mobile `390×844` `DualSwitcher` closes mobile sidebar sheet | **PASS** | Opened mobile sidebar -> `切换协作空间` -> clicked `管理协作空间`: navigated to `/workspaces`, `[data-sidebar="sidebar"][data-mobile="true"][data-state="open"]` closed (`sheetOpenAfterManageClick: 0`), `<main id="content">` had `aria-hidden: null`, and main search input received direct click/focus without pressing `Escape` (`mainSearchFocused: true`). Switching to a different workspace (`Reverify Beta Edited` / `Reverify Alpha`) inside mobile `DualSwitcher` also closed the mobile sidebar sheet (`sheetOpenAfterSwitch: 0`). |
| **F-W22-5** | Manifest alignment & regeneration | **PASS** | Verified via `load_manifest_file`, `prestart.sh`, `GET /api/v1/platform/modules/manifest`, `/dashboard` (`driftBannerCount: 0`), and isolated `--edition items` regeneration check (see §2). |
| **N-W22-2** | Self-removal & self-suspension zero spurious `403` | **PASS** | Executed both self-removal (`DELETE /api/v1/workspaces/{id}/members/{self}` -> `204 No Content`) and self-suspension (`PUT /api/v1/workspaces/{id}/members/{self}` -> `200 OK`) on `/workspaces/$workspaceId/members`: both redirected to `/workspaces` with `spurious403Count: 0`, `consoleErrorCount: 0`, and `uvicorn403Count: 0` (immediate `GET /api/v1/workspaces?...` returned `200 OK`, zero `403` lines across the entire `uvicorn.log`). |

---

## 5. Open Finding (`F-W22-3` Still Reproducible on `2e8f278`)

### Finding F-W22-3 (Medium — `Escape` Inside `MemberPickerCombobox` Still Closes Parent `Dialog` on First Press)
- **Affected Files**:
  - [`member-picker-combobox.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/member-picker-combobox.tsx#L105-L119) (also lines 153–158)
  - [`workspace-member-dialogs.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-member-dialogs.tsx#L199-L326) (`AddWorkspaceMemberDialog` and `TransferOwnershipDialog`)
- **Root Cause**:
  1. When `AddWorkspaceMemberDialog` or `TransferOwnershipDialog` opens (`open = true`), Radix `@radix-ui/react-dismissable-layer` (`1.1.11`, [`index.mjs`](file:///home/antigravity/RaykieLee/Synapse/apps/web/node_modules/.pnpm/@radix-ui+react-dismissable-layer@1.1.11_@types+react-dom@19.2.3_@types+react@19.2.14___1028c2c016475a479b27a6c04520b6b2/node_modules/@radix-ui/react-dismissable-layer/dist/index.mjs#L59-L67)) invokes `@radix-ui/react-use-escape-keydown` (`1.1.1`, [`index.mjs`](file:///home/antigravity/RaykieLee/Synapse/apps/web/node_modules/.pnpm/@radix-ui+react-use-escape-keydown@1.1.1_@types+react@19.2.14_react@19.2.5/node_modules/@radix-ui/react-use-escape-keydown/dist/index.mjs#L12)) immediately on mount, registering `ownerDocument.addEventListener("keydown", handleKeyDown, { capture: true })` while `MemberPickerCombobox`'s `isOpen` is still `false`.
  2. When the user later clicks `input[role="combobox"]` (`isOpen` transitions `false -> true`), `MemberPickerCombobox`'s `useEffect([isOpen])` registers `document.addEventListener('keydown', handleCaptureEscape, { capture: true })` **after** Radix's capture listener on `document`.
  3. Per DOM event dispatch order, capture listeners attached to the same `EventTarget` (`document`) execute in **registration order**. Consequently, on the first `Escape` keydown, Radix's `useEscapeKeydown` executes first, sees `!event.defaultPrevented`, and calls `onDismiss()` — closing the entire `<Dialog>` before `handleCaptureEscape` (`event.stopImmediatePropagation()`) or React's bubble-phase `onKeyDown` ever executes.
- **Reproduction Steps**:
  1. Open `/workspaces/{wsId}/members` and click `添加成员` (`Add member`) or `转让所有权` (`Transfer ownership`).
  2. Click `input[role="combobox"]` so `[role="listbox"]` becomes visible.
  3. Press `Escape` once on `input[role="combobox"]`.
  4. Observe both `[role="listbox"]` and `[role="dialog"]` close immediately (`dialogStillOpenAfterFirstEsc: false`, `transferDialogOpenAfterFirstEsc: false`).
- **Recommended Fix**:
  - Register `handleCaptureEscape` on `window` (`window.addEventListener('keydown', handleCaptureEscape, { capture: true })`), because `window` capture phase runs strictly before `document` capture phase regardless of listener registration order; **and/or** guard `DialogContent`'s `onEscapeKeyDown` prop when the child combobox listbox is open.

---

## 6. W2.2 & Wave 1 F1 Regression Spot-Check Results — **PASS**

| Check ID | Flow Verified | Result | Evidence |
| --- | --- | --- | --- |
| `F1-DASHBOARD-OPEN-ITEMS` | Dashboard Open Items CTA & `GET /api/v1/items` | **PASS** | Clicked `进入 Items 示例` on `/dashboard` -> navigated to `/w/{defaultWsId}/items` with `GET /api/v1/items` returning `200 OK`. |
| `REGRESSION-DEFAULT-ARCHIVE-WARN` | Archive warning on default + active workspace | **PASS** | Archive `AlertDialog` on `默认空间` showed both `defaultWarning` (`默认协作空间`) and `activeWarning` (`当前激活的工作空间`) before cancel. |
| `REGRESSION-CREATE-EDIT-ARCHIVE-PREP` | Create validation, slug auto-derive, dirty-close guard, `409 SLUG_CONFLICT`, Edit (slug disabled), Archive | **PASS** | Verified blank validation alerts, `dirty-guard-test` slug derivation, `继续编辑` dirty guard, `409 Conflict` `已存在相同的空间标识` inline error, disabled slug input in Edit dialog, and archiving `wsBeta`. |
| `REGRESSION-RESTORE-WORKSPACE` & `REGRESSION-QUICK-ENTER` | Restore archived workspace & Quick Enter | **PASS** | Restored `wsBeta` via `include_archived` switch -> `恢复` -> `确认恢复`; clicked `进入`/`打开` on `wsBeta` and `wsAlpha` -> navigated to `/w/{wsId}/items`. |
| `REGRESSION-MEMBERS-BREADCRUMB` | Breadcrumb on `/workspaces/$id/members` | **PASS** | Rendered `Default Tenant / 协作空间 / Reverify Alpha ... / 成员`. |
| `REGRESSION-ADD-MEMBERS` & `REGRESSION-MEMBER-LIFECYCLE` | Inactive tenant user exclusion, member add, last-owner lock, suspend/reactivate/remove/re-add | **PASS** | `inactiveTmUser` excluded from combobox (`未找到匹配的活跃组织成员`); last-owner `暂停`/`移除` disabled; `memberUser` suspended, reactivated, removed, filtered via `已移除`, and re-added via `重新加入`. |
| `REGRESSION-G4-INLINE-ERROR` | `409 TARGET_TENANT_MEMBERSHIP_INACTIVE` inline error | **PASS** | Deactivated `candidateUser`'s `TenantMembership` before submit -> inline `role="alert"` (`没有活跃的组织成员资格...`) displayed inside dialog while actor stayed authenticated on `/workspaces/{wsId}/members`. |
| `REGRESSION-TRANSFER-OWNERSHIP` & `REGRESSION-TWO-OWNER-SELF-DEMOTE` | Ownership transfer & two-owner self-demotion | **PASS** | Transfer dialog excluded self, required checkbox, demoted actor to `admin`, hid `转让所有权`; separately promoted 2nd owner (`2 名活跃所有者`) and confirmed `确认降级自己的空间角色？` AlertDialog (`1 名活跃所有者`). |
| `REGRESSION-VIEWER-AND-I18N` | Viewer read-only UI & `zh-CN` / `en-US` toggle | **PASS** | `viewerUser` saw zero `编辑`/`归档`/`添加成员`/`转让所有权`/`暂停`/`移除` controls; toggling `LanguageSwitch` rendered `Back to Workspaces` / `Scope boundary` with zero raw `workspaces.*` keys. |
| `RUNTIME-CLEAN` | Stability across all contexts | **PASS** | `0` uncaught `pageerror`s, `0` HTTP `5xx` responses, `0` unexpected console errors (excluding the 2 intentional `409` error-handling tests), and `0` `403`/`500` lines in `uvicorn.log`. |

---

## 7. Cleanup Verification

- Stopped temporary `uvicorn` (`task-87`) and Vite (`task-88`) daemon processes.
- Removed temporary Docker containers `synapse-w22-reverify-pg` and `synapse-w22-reverify-redis`.
- Removed scratch verification files (`reverify_w2_2.mjs`, `uvicorn.log`) and temporary `/tmp/synapse-codegen-verify`.
- Verified `git status --short` leaves zero tracked product files modified and branch remains `feat/fast-vben-platform` at `2e8f278`.
