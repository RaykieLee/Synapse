# W2.2 Workspace Management Final Re-Verification Report (`5d3f1bf`)

- **Date**: 2026-12-05
- **Branch**: `feat/fast-vben-platform` (unchanged)
- **Verified Commit**: `5d3f1bf` (`fix(workspaces): intercept combobox Escape at window capture and dialog failsafe (F-W22-3)`)
- **Verifier Role**: Independent Verifier (read-only code inspection + build/lint/unit/pytest + live runtime & Playwright E2E verification; zero product files under `apps/api/app/**` or `apps/web/src/**` edited)
- **Overall Verdict**: **FAIL**
  - **F-W22-3 (`Escape` dismissal & `ArrowDown -> Escape -> Escape`)**: **PASS** — completely fixed in both [`AddWorkspaceMemberDialog`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-member-dialogs.tsx#L64-L341) and [`TransferOwnershipDialog`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/workspace-member-dialogs.tsx#L354-L617) on both Desktop (`1280×800`) and Mobile (`390×844`).
  - **Regression Sanity (`F-W22-1`, `F-W22-2`, `F-W22-4`, `F-W22-5`, `N-W22-2`, build/lint/unit tests, `ruff`, `app_runtime` `test_workspaces.py`)**: **PASS** — zero regressions.
  - **New Finding `F-W22-6` (Check `e` `Tab`-away requirement)**: **FAIL** — Pressing `Tab` away from `input[role="combobox"]` while `[role="listbox"]` is open fails to close an overflowing `[role="listbox"]` on the first `Tab` (focus enters scrollable `<div role="listbox">`) and causes Radix `FocusScope`'s `MutationObserver` to snap focus back to `<div role="dialog">` when the listbox unmounts during `focusout`, creating a keyboard `Tab` trap in both dialogs (`combobox -> listbox -> dialog -> combobox` / `combobox -> dialog -> combobox`).

---

## 1. Test Environment & Verification Scope

- **PostgreSQL 17**: Disposable Docker container `synapse-w22-final-pg` (`postgres:17`, `127.0.0.1:25432`) with two fresh databases: `synapse_final_verify` (live runtime/Playwright E2E) and `synapse_final_pytest` (`pytest`).
- **Redis 8**: Disposable Docker container `synapse-w22-final-redis` (`redis:8-alpine`, `127.0.0.1:26379`, DB `/0` for live API, DB `/1` for pytest).
- **Database Provisioning & Seed**: `apps/api/scripts/prestart.sh` executed on both DBs with `APP_EDITION=items` and `BUILD_MANIFEST_PATH=/home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json`.
  - Verified `app_runtime` role: `rolsuper=f, rolbypassrls=f`.
  - Verified forced RLS (`relrowsecurity=t, relforcerowsecurity=t`) on `items.item`, `public.workspace`, and `public.workspacemembership`.
  - Verified default plan seed: `standard | items | t`.
- **Backend API Server**: FastAPI (`uvicorn app.main:app --host 127.0.0.1 --port 28000`) connected strictly as `POSTGRES_USER=app_runtime` with `APP_EDITION=items`, `BUILD_MANIFEST_PATH=/home/antigravity/RaykieLee/Synapse/artifacts/items/build-manifest.json`, and `LOGIN_SLIDER_CAPTCHA_ENABLED=false`.
- **Frontend Dev Server**: Vite (`vite --host 127.0.0.1 --port 25173 --strictPort`, `VITE_API_PROXY_TARGET=http://127.0.0.1:28000`).
- **Browser**: Headless Chromium (`/opt/ms-playwright/chromium-1255/chrome-linux64/chrome`) via Playwright `1.59.1` at `1280×800` (Desktop) and `390×844` (`hasTouch: true, isMobile: true`).
- **Simulated / Excluded Scope**: Slider CAPTCHA disabled in runtime E2E (`LOGIN_SLIDER_CAPTCHA_ENABLED=false`); no real SMTP/SMS/OIDC/S3 credentials required or exercised within W2.2 scope.

---

## 2. Build, Lint, Unit Tests & Backend `app_runtime` Pytest — **PASS**

| Check | Command (Cwd) | Result | Concrete Evidence |
| --- | --- | --- | --- |
| Frontend Build | `pnpm --dir apps/web build` (repo root) | **PASS** | `tsc -b && vite build` transformed 2227 modules, `✓ built in 1.71s` (exit `0`). |
| Frontend Lint | `pnpm --dir apps/web lint` (repo root) | **PASS** (warnings) | `eslint .` exited `0`: `0 errors, 15 warnings` (all `react-refresh/only-export-components`). |
| Frontend Unit Tests | `pnpm --dir apps/web test -- --run` (repo root) | **PASS** | `vitest run`: `6 passed` files, `33 passed` tests (`workspace-management.test.ts` `13/13` passed). |
| Backend Lint | `.venv/bin/ruff check .` (`apps/api`) | **PASS** | `All checks passed!` (exit `0`). |
| Backend `app_runtime` Pytest | `POSTGRES_USER=app_runtime ... .venv/bin/pytest -v tests/api/routes/test_workspaces.py` (`apps/api` against `synapse_final_pytest` + Redis `/1`) | **PASS** | `7 passed, 19 warnings in 15.27s` (`test_default_workspace_seeded_for_default_and_new_tenants`, `test_workspace_crud_members_last_owner_transfer_and_superuser_boundary`, `test_tenant_suspension_revokes_workspace_access_and_rejoin_does_not_auto_restore`, `test_real_pg_dual_scope_rls_enforced_under_app_runtime`, `test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10`, `test_bootstrap_default_plan_items_entitlement_and_workspace_item_count`, `test_workspace_w2_2_gaps_g1_to_g5`). |

---

## 3. F-W22-3 Primary Target Verification Matrix (`1280×800` & `390×844`)

| Sub-Check | `AddWorkspaceMemberDialog` (`1280×800`) | `AddWorkspaceMemberDialog` (`390×844`) | `TransferOwnershipDialog` (`1280×800`) | `TransferOwnershipDialog` (`390×844`) |
| --- | --- | --- | --- | --- |
| **a)** Open dialog -> `[role="listbox"]` does NOT auto-open | **PASS** (`initialListboxOpen: false`, `aria-expanded="false"`) | **PASS** (`initialListboxOpen: false`, `aria-expanded="false"`) | **PASS** (`initialListboxOpen: false`, `aria-expanded="false"`) | **PASS** (`initialListboxOpen: false`, `aria-expanded="false"`) |
| **b)** Click `input[role="combobox"]` -> `[role="listbox"]` opens | **PASS** (`afterClickListboxOpen: true`, `aria-expanded="true"`) | **PASS** (`afterClickListboxOpen: true`, `aria-expanded="true"`) | **PASS** (`afterClickListboxOpen: true`, `aria-expanded="true"`) | **PASS** (`afterClickListboxOpen: true`, `aria-expanded="true"`) |
| **c)** 1st `Escape` -> `[role="listbox"]` closes & `[role="dialog"]` STAYS OPEN | **PASS** (`afterEsc1ListboxOpen: false`, `afterEsc1DialogOpen: true`, `aria-expanded="false"`) | **PASS** (`afterEsc1ListboxOpen: false`, `afterEsc1DialogOpen: true`, `aria-expanded="false"`) | **PASS** (`afterEsc1ListboxOpen: false`, `afterEsc1DialogOpen: true`, `aria-expanded="false"`) | **PASS** (`afterEsc1ListboxOpen: false`, `afterEsc1DialogOpen: true`, `aria-expanded="false"`) |
| **d)** 2nd `Escape` -> parent `[role="dialog"]` closes | **PASS** (`afterEsc2DialogOpen: false`) | **PASS** (`afterEsc2DialogOpen: false`) | **PASS** (`afterEsc2DialogOpen: false`) | **PASS** (`afterEsc2DialogOpen: false`) |
| **e1)** Programmatic focus (`listbox: false`) -> `ArrowDown` -> `Escape` -> `Escape` | **PASS** (`afterFocusListboxOpen: false`, `afterArrowDownListboxOpen: true`, `arrowEsc1ListboxOpen: false`, `arrowEsc1DialogOpen: true`, `arrowEsc2DialogOpen: false`) | **PASS** (`afterFocusListboxOpen: false`, `afterArrowDownListboxOpen: true`, `arrowEsc1ListboxOpen: false`, `arrowEsc1DialogOpen: true`, `arrowEsc2DialogOpen: false`) | **PASS** (`afterFocusListboxOpen: false`, `afterArrowDownListboxOpen: true`, `arrowEsc1ListboxOpen: false`, `arrowEsc1DialogOpen: true`, `arrowEsc2DialogOpen: false`) | **PASS** (`afterFocusListboxOpen: false`, `afterArrowDownListboxOpen: true`, `arrowEsc1ListboxOpen: false`, `arrowEsc1DialogOpen: true`, `arrowEsc2DialogOpen: false`) |
| **e2)** `Tab` away from combobox closes `[role="listbox"]` without closing dialog & advances focus | **FAIL (`F-W22-6`)**: `scrollHeight=1048 > clientHeight=190`; 1st `Tab` keeps `[role="listbox"]` open (`afterTab1ListboxOpen: true`, `activeElement: DIV[role="listbox"]`); 2nd `Tab` closes listbox (`afterTab2ListboxOpen: false`) but snaps focus to `DIV[role="dialog"]`; 3rd `Tab` re-opens combobox (`Tab` trap). | **FAIL (`F-W22-6`)**: Identical (`scrollHeight=1048 > clientHeight=190`; `afterTab1ListboxOpen: true`, `activeElement: DIV[role="listbox"]`; `afterTab2ListboxOpen: false`, `activeElement: DIV[role="dialog"]`). | **PARTIAL FAIL (`F-W22-6`)**: With non-overflowing listbox (`scrollHeight=164 === clientHeight=164`), 1st `Tab` closes `[role="listbox"]` (`afterTab1ListboxOpen: false`, `afterTab1DialogOpen: true`), **but** focus snaps to `DIV[role="dialog"]` instead of `BUTTON[role="checkbox"]`, causing 2nd `Tab` to re-enter `INPUT[role="combobox"]` and reopen `[role="listbox"]`. | **PARTIAL FAIL (`F-W22-6`)**: Non-overflowing (`scrollHeight=60 === clientHeight=60`); `afterTab1ListboxOpen: false`, `afterTab1DialogOpen: true`, `afterTab1ActiveElement: DIV[role="dialog"]` (same `FocusScope` snap-back loop). |

---

## 4. Open Finding (`F-W22-6`)

### Finding F-W22-6 (Medium/High — `Tab` Away From `MemberPickerCombobox` Traps Focus in Dialog Loop & Fails to Close Overflowing Listbox on First `Tab`)
- **Affected Files**:
  - [`member-picker-combobox.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/member-picker-combobox.tsx#L200-L214) (`containerRef` `onBlur` handler) and [`member-picker-combobox.tsx`](file:///home/antigravity/RaykieLee/Synapse/apps/web/src/modules/platform/workspaces/member-picker-combobox.tsx#L276-L282) (`<div role="listbox">` missing `tabIndex={-1}`, `handleKeyDown` missing `'Tab'` handling).
- **Root Cause**:
  1. **Scrollable `<div role="listbox">` steals 1st `Tab`**: `<div role="listbox">` has `max-h-48 overflow-y-auto` without `tabIndex={-1}`. Whenever 4 or more candidates exist (`scrollHeight > clientHeight`, e.g., `1048 > 190` in `AddWorkspaceMemberDialog`), Chromium inserts `<div role="listbox">` into the sequential `Tab` order. Pressing `Tab` from `input[role="combobox"]` moves focus into `<div role="listbox">`, which is inside `containerRef.current`, so `onBlur` sees `containerRef.current.contains(nextFocused) === true` and leaves `[role="listbox"]` open (`afterTab1ListboxOpen: true`).
  2. **Radix `FocusScope` `MutationObserver` snaps focus back to `DIV[role="dialog"]`**: When focus eventually leaves `containerRef` (`focusout` fires *before* `focusin` on the next control, while `document.activeElement` is momentarily `document.body`), `onBlur` calls `setOpen(false)` and unmounts `<div role="listbox">`. In `@radix-ui/react-focus-scope` ([`index.mjs`](file:///home/antigravity/RaykieLee/Synapse/apps/web/node_modules/.pnpm/@radix-ui+react-focus-scope@1.1.7_@types+react-dom@19.2.3_@types+react@19.2.14__@types+_ba36e4abb1b5b8160094c10bc652129f/node_modules/@radix-ui/react-focus-scope/dist/index.mjs#L52-L58)), `handleMutations2` observes `removedNodes.length > 0` while `document.activeElement === document.body` and calls `focus(container)` — pulling focus onto `<div role="dialog">` instead of the Role `<SelectTrigger>` or Confirm `<Checkbox>`. Pressing `Tab` again enters `input[role="combobox"]`, where `lastKeyWasTabRef.current === true` re-opens `[role="listbox"]`, creating an endless keyboard trap (`WCAG 2.1.2`).
- **Concrete Reproduction & Observed Sequences**:
  - `AddWorkspaceMemberDialog` (5 active tenant users; `FOCUSOUT`/`TAB` trace in Chromium `1280×800` & `390×844`):
    - Open `Add member` -> click `input[role="combobox"]` -> press `Tab` repeatedly:
    - `TAB_1`: `{ tag: 'DIV', role: 'listbox', listboxOpen: true }`
    - `TAB_2`: `{ tag: 'DIV', role: 'dialog', listboxOpen: false }`
    - `TAB_3`: `{ tag: 'INPUT', role: 'combobox', listboxOpen: true }`
    - `TAB_4`: `{ tag: 'DIV', role: 'listbox', listboxOpen: true }`
    - `TAB_5`: `{ tag: 'DIV', role: 'dialog', listboxOpen: false }`
  - `TransferOwnershipDialog` (`FOCUSOUT`/`FOCUSIN` trace in Chromium `1280×800` & `390×844`):
    - Open `Transfer ownership` -> click `input[role="combobox"]` -> press `Tab` repeatedly:
    - With listbox closed: `Tab` moves cleanly to `BUTTON[role="checkbox"]`.
    - With listbox open: `FOCUSOUT: INPUT -> BUTTON checkbox` -> `FOCUSIN: DIV dialog radix-_r_17_` (`TRANSFER_TAB_1`: `{ tag: 'DIV', role: 'dialog', listboxOpen: false }`; `TRANSFER_TAB_2`: `{ tag: 'INPUT', role: 'combobox', listboxOpen: true }`; `TRANSFER_TAB_3`: `{ tag: 'DIV', role: 'dialog', listboxOpen: false }`; `TRANSFER_TAB_4`: `{ tag: 'INPUT', role: 'combobox', listboxOpen: true }`).
- **Recommended Fix**:
  1. Add `tabIndex={-1}` on `<div role="listbox">` so the scrollable popup is never inserted into the sequential `Tab` order.
  2. In `handleKeyDown`, when `event.key === 'Tab' && isOpen`, close the listbox **without** `event.preventDefault()` (or defer `onBlur` dismissal via `requestAnimationFrame` / after `focusin` settles when `document.activeElement !== document.body`!). Closing synchronously during `keydown` runs while `document.activeElement` is still `input[role="combobox"]` (so `FocusScope` `handleMutations2` sees `focusedElement !== document.body` and does not steal focus), allowing native `Tab` to move directly to `<SelectTrigger>` / `<Checkbox>`. Also defer or avoid synchronous unmount during `focusout` if focus moves from the Clear button (`X`) via `Tab` (e.g., check in `focusin` on `document` or `setTimeout(..., 0)` / `requestAnimationFrame`).

---

## 5. Regression Sanity Verification Matrix (`5d3f1bf`) — **PASS**

| Regression Check | Scope & Viewport | Result | Concrete Evidence |
| --- | --- | --- | --- |
| **F-W22-1** | Directory (`/workspaces`, `1280×800`) | **PASS** | With `?keyword=fw22-arch-mxa94cmp&include_archived=true`, clicking `清除搜索` (`Clear search`) dropped `keyword` (`?include_archived=true`) and restored active+archived workspaces; toggling `include_archived` OFF cleared URL query (`""`); clicking `重置筛选` (`Reset filters`) from empty state (`?keyword=no-match-...&include_archived=true`) cleared URL query (`""`) and restored active workspaces. |
| **F-W22-1** | Members (`/workspaces/$id/members`, `1280×800`) | **PASS** | With `?keyword=fw22-cand-...&status=active`, clicking `清除搜索` dropped `keyword` (`?status=active`); switching status back to `当前成员（正常/暂停）` (`all`) cleared URL query (`""`); clicking `重置筛选` from `?keyword=no-member-...&status=removed` cleared URL query (`""`) and restored members table. |
| **F-W22-2** | `AddWorkspaceMemberDialog` & `TransferOwnershipDialog` (`1280×800` & `390×844`) | **PASS** | Opening `[role="listbox"]` caused `0px` vertical shift of `<DialogFooter>` `Cancel` button (`cancelShiftY: 0` across both dialogs & viewports). Clicking `取消` while `[role="listbox"]` was open closed the dialog on **first click** (`closedOnFirstCancel: true` on desktop & mobile). Selecting `[role="option"]` and submitting (`PUT /members/{id}` -> `200 OK`, `POST /transfer-ownership` -> `200 OK`, and submitting `AddWorkspaceMemberDialog` with `[role="listbox"]` still open -> `200 OK`) all succeeded cleanly. |
| **F-W22-4** | Mobile `DualSwitcher` (`390×844`, `hasTouch: true`) | **PASS** | Opened mobile sidebar -> `切换协作空间` -> clicked `管理协作空间` (`/workspaces` link): navigated to `/workspaces`, `[data-sidebar="sidebar"][data-mobile="true"][data-state="open"]` count = `0`, `main#content` `aria-hidden` = `null`. Zero horizontal overflow across `/dashboard` (`scrollWidth: 390`), `/workspaces` (`scrollWidth: 390`), `/workspaces/$id/members` (`scrollWidth: 390`), `AddWorkspaceMemberDialog` (`dlgWidth: 374, lbHeight: 192, cancelHeight: 44`), and `TransferOwnershipDialog` (`dlgWidth: 374, lbHeight: 62, cancelHeight: 44`). |
| **F-W22-5** | `/dashboard` Manifest Alignment (`1280×800`) | **PASS** | `GET /api/v1/platform/modules/manifest` returned `200 OK` (`edition: "items"`, `manifest_digest: "sha256:3f86900ffe0bdce3fe2506a3f23d5d22f4654f09afc9c54b40c7418d075ba6bc"`, `source_revision: "28b22185d61a20f7b2c1694450cedc59e088fbca"`). `/dashboard` rendered `bannerCount: 0` (no `ManifestMismatchBanner`) and `进入 Items 示例` CTA navigated cleanly to `/w/aaeb7bfa-f61a-4dde-9b88-0dc28b577f1b/items`. |
| **N-W22-2** | Self-removal redirect (`1280×800`) | **PASS** | Demoted `ownerUser` (now `admin` after ownership transfer) clicked `移除` on self row -> confirmed self-removal warning -> `DELETE /api/v1/workspaces/{id}/members/{self}` returned `204 No Content`, immediately redirected to `/workspaces`, and `GET /api/v1/workspaces?...` returned `200 OK` with `spurious403Count: 0` and `consoleErrorCount: 0`. |
| **Runtime & Server Log Stability** | All Playwright contexts + `uvicorn` (`432` lines) | **PASS** | `pageErrors: []`, `http5xx: []`, `http403: []`, `consoleErrors: []`; zero `403` and zero `500` status lines across the entire `uvicorn` log. |

---

## 6. Limitations

- Login slider CAPTCHA was disabled (`LOGIN_SLIDER_CAPTCHA_ENABLED=false`) for automated E2E login.
- No external SMTP, SMS, OIDC, or S3 services were exercised (outside W2.2 scope).
- Verification focused specifically on commit `5d3f1bf` (`F-W22-3` fix and W2.2 regression surface `F-W22-1`, `F-W22-2`, `F-W22-4`, `F-W22-5`, `N-W22-2`); unrelated legacy full-tree pytest fixture `test_master_data_lifecycle.py` (noted in initial report `N-W22-3`) was not re-run.

---

## 7. Cleanup Verification

- Stopped temporary `uvicorn` and Vite dev server daemon processes.
- Removed disposable Docker containers `synapse-w22-final-pg` and `synapse-w22-final-redis`.
- Removed scratch verification script `final_verify_w22.mjs`.
- Confirmed `git status --short` has zero edits to tracked product code and repository remains on `feat/fast-vben-platform` at commit `5d3f1bf`.
