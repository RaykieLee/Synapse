# W2.3 UX & Frontend/Backend Contract Specification: Tenant RBAC & Organization Management

> **Branch**: `feat/fast-vben-platform`  
> **Scope**: Wave 2.3 ONLY — Users (`/system/users`), Roles (`/system/roles`), Menus (`/system/menus`), Departments (`/system/departments`), and Posts (`/system/posts`).  
> **Authorities**: `docs/tenancy-contract.md`, `docs/tenant-optimization-principles-and-gap-review.md` (§2, §3, §7), `apps/api/app/api/routes/{users,roles,menus,departments,posts}.py`, `apps/api/app/platform/bootstrap_navigation.py`, `apps/api/app/main.py`.  
> **Reviewer**: Independent UX Reviewer (`ux-reviewer`, 2026-12-05)

---

## 1. Information Architecture, Canonical Routes & Scope Boundaries

| Screen | Canonical Route | Permission (`:list`) | Button Permission Codes | Scope Layer |
| --- | --- | --- | --- | --- |
| **Users** | `/system/users` | `system:user:list` | `system:user:{create,update,delete}` | Tenant Scope (+ Data Scope) |
| **Roles** | `/system/roles` | `system:role:list` | `system:role:{create,update,delete}` | Tenant Scope |
| **Menus** | `/system/menus` | `system:menu:list` | `system:menu:{create,update,delete}` | Global Platform Catalog *(writes superuser-only per G2)* |
| **Departments** | `/system/departments` | `system:department:list` | `system:department:{create,update,delete}` | Tenant Scope |
| **Posts** | `/system/posts` | `system:post:list` | `system:post:{create,update,delete}` | Tenant Scope |

- Add dedicated routes `/_authenticated/system/{index,users,roles,menus,departments,posts}.tsx`, keeping `/_authenticated/system/$.tsx` for Wave 3–4 routes.
- None of `/system/*` send `X-Workspace-ID`. Tenant RBAC is orthogonal to Workspace collaboration roles; revoking/disabling a user in `/system/users` immediately revokes their Workspace memberships in the current tenant without auto-restoring on re-enable.
- Missing `:list` permission renders a calm 403 page without issuing data requests; missing action permissions hide buttons; entity protections (built-in admin, `is_system` role, self-delete/disable, non-empty parent) render **disabled with lock icon + tooltip**.

---

## 2. Core User Flows & Interaction States

Shared standards: URL-backed filters/pagination (`validateSearch`, filter changes reset `page=1`), skeleton loading, `keepPreviousData` refetching, distinguished 0-record vs 0-match empty states, out-of-range page clamping, dirty-form close guard, pending submit lock (`aria-busy="true"`), explicit `null` when clearing nullable fields.

### 2.1 Users (`/system/users`)
- **URL Search**: `{ keyword?, status?: 'all'|'active'|'inactive', department_id?, page?, page_size? }`.
- **Data Scope Cue**: Non-superuser actors see subtle `"Results follow your role data scope"` indicator.
- **Columns / Cards**: User (avatar, `full_name`, `email`, `mobile`, `Superuser`/`Protected`/`You` badges), Department (resolved name), Status (`Active`/`Disabled`), MFA (`mfa_enabled` badge, G4), Created At, Actions (**Edit**, **Assign Roles & Posts**, **Reset Password**, **Reset MFA**, **Disable/Enable**, **Delete**).
- **Create User Drawer (`POST /users`)**: `email`, `password` (8–128), `full_name`, `mobile`, `department_id` (tree select), `is_active`, `is_superuser` (superuser-only). Toast includes **"Assign Roles & Posts"** quick action.
- **Edit User Drawer (`PATCH /users/{id}`)**: **MUST send dirty fields only** (built-in admin allows ONLY `department_id`; lock identity fields with banner when `is_protected`).
- **Assign Roles & Posts Drawer (`GET/PUT /users/{id}/roles` + `/posts`)**: Parallel `Promise.allSettled` for changed sections only; partial-success preserves failed section as dirty with targeted Retry button.
- **Reset Password Dialog**: Uses `PATCH /api/v1/users/{id}` with `{ password }` (G3), noting immediate session revocation.
- **Reset MFA AlertDialog (`POST /users/{id}/mfa/reset`)**: Explains clearing TOTP + recovery codes + revoking sessions; disabled when `!mfa_enabled` or `is_protected`.
- **Disable / Enable / Delete User AlertDialogs**:
  - **Disable (`is_active: false`)**: Prominent warning — revokes sessions, **immediately suspends all Workspace memberships in this tenant**, and **re-enabling later will NOT auto-restore Workspace memberships**.
  - **Enable (`is_active: true`)**: Reminds that previously revoked Workspace memberships are not auto-restored.
  - **Delete (`DELETE /users/{id}`)**: Removes tenant membership, permanently marks Workspace memberships `REMOVED`, revokes sessions; disabled for self, `is_protected`, and superuser targets when actor is non-superuser.
- **CSV Export / Template / Import** (optional toolbar menu): `GET /users/export`, `GET /users/import-template`, `POST /users/import` showing exact `{ total, success, failed }` + row-error table.

### 2.2 Roles (`/system/roles`)
- **URL Search**: `{ keyword?, page?, page_size? }`.
- **Built-in Role Protections (`is_system === true`)**: Lock `code` on Edit, disable Delete with tooltip, prevent deactivating `super_admin` (G5), never expose `is_system` on Create.
- **Create / Edit Role Drawer (`POST/PATCH /roles`)**: `name`, `code`, `sort`, `is_active`, `description`, **Data Scope** using exact wire values **`all`**, **`department`**, **`department_and_children`**, **`self`**, **`custom`** (G3).
  - When `data_scope === 'custom'`, show searchable expandable **Custom Department Tree Picker** (`>= 1` department required; independent node selection matching `RoleDataScopeDepartment` exact IDs).
- **Menu Permission Tree Drawer (`GET/PUT /roles/{id}/menus`)**: Excludes `platform:*` nodes for tenant roles, supports search + Expand/Collapse + tri-state checkboxes (`aria-checked="mixed"`), submits **both checked and indeterminate ancestor IDs** so dynamic sidebar hierarchy remains intact.

### 2.3 Menus (`/system/menus`)
- **Scope Banner**: `"Global Navigation Catalog"` banner; non-superusers see **Read-Only mode** (G2).
- **Tree Table**: Fetches `GET /menus?page_size=500`, client-side ancestor-preserving search & type filter (`directory|menu|button`), Expand/Collapse All, `+ Add Child` (hidden on `button`), Edit, Delete (disabled when `children.length > 0`).
- **Create / Edit Drawer**: Dynamic fields by `type`; Parent selector disables self, all descendants, and all `button` nodes (server `400 MENU_PARENT_CYCLE` fallback); searchable Icon Picker backed by exported `ICON_CATALOG` from `icon-map.tsx` (`lucide:*`); `409 MENU_PERMISSION_CODE_CONFLICT` inline on `permission_code`.

### 2.4 Departments (`/system/departments`)
- **Tree Table**: Fetches `GET /departments?page_size=500`, client-side ancestor-preserving search, Expand/Collapse All, Leader (`leader_name`/`leader_email`, G4), `+ Add Child`, Edit, Delete (disabled when active `children.length > 0`).
- **Create / Edit Drawer**: `name`, `code`, `parent_id` (tree select disabling self & descendants), `leader_user_id` (searchable tenant user combobox — no raw UUID input; graceful read-only fallback if `GET /users` is 403), `sort`, `is_active`, `remark`.
- **Delete Guard**: Handles `400 DEPARTMENT_HAS_CHILDREN` and `400 DEPARTMENT_HAS_USERS` (with link to `/system/users?department_id={id}`).

### 2.5 Posts (`/system/posts`)
- **URL Search**: `{ keyword?, status?: 'all'|'active'|'inactive', page?, page_size? }`.
- **Columns & Drawer**: `name`, `code`, `sort`, `is_active`, exact backend field **`remark`** (0–255, NOT `description`), `409 POST_CODE_CONFLICT` inline on `code`, `400 POST_IN_USE` inline in Delete confirmation.

---

## 3. Live Cache Invalidation, Mobile (`390px`) & Accessibility

- **Live Sidebar & Permission Refresh**: Mutations on `/menus`, `/roles` (including `/roles/{id}/menus`), and self-role updates on `/users/{id}/roles` MUST invalidate `menus-me` and `permissions-me` so the sidebar & button permissions update live. Disabling/deleting a user invalidates tenant `workspaces` & `workspace-members` prefixes.
- **Mobile (`390px`)**: Zero horizontal overflow; `< md` renders stacked cards (tree indentation capped at 3 levels with ancestor path subtitle); `>= 44×44px` touch targets; scrollable dialogs/drawers with sticky header/footer.
- **A11y & i18n**: WAI-ARIA tree/combobox/radiogroup roles, tri-state `aria-checked="mixed"`, focus trap & restoration, `role="alert"` (no duplicate form toasts), polite `aria-live`, non-color status badges, full `zh-CN` & `en-US` parity.

---

## 4. Concrete Backend/Frontend Contract Gaps to Resolve in W2.3

| ID | Priority | Resolution |
| --- | --- | --- |
| **G1** | **P0** | Fix soft-delete residual blocking bugs in `departments.py` (`delete_department` must filter `Department.archived_at.is_(None)` and `TenantMembership.is_active == True`) and `posts.py` (`delete_post` must join active `TenantMembership`). |
| **G2** | **P0** | Restrict global `POST/PATCH/DELETE /api/v1/menus` to `get_current_active_superuser` (preventing cross-tenant menu mutation); render `/system/menus` read-only for non-superusers. |
| **G3** | **P0** | Align frontend strictly to wire names: `department`/`department_and_children` data scopes, Post `remark`, admin password reset via `PATCH /users/{id}` `{password}`, dirty-fields-only User edit PATCH. |
| **G4** | **P1** | Add `mfa_enabled: bool` and `is_protected: bool` to `UserPublic`; add `leader_name: str | None` and `leader_email: str | None` to `DepartmentPublic`. |
| **G5** | **P1** | Force `is_system=False` in `create_role`; block deactivating built-in `super_admin` role; disallow granting `platform:*` menus to non-superuser tenant roles in `PUT /roles/{id}/menus`. |
| **G6** | **P1** | Return `409 USER_EMAIL_CONFLICT` on `POST /users` duplicate email; block self-disable & last active superuser disable in `PATCH /users/{id}`; register all W2.3 domain error codes in `main.py`. |
| **G7** | **P1** | Restrict `Menu.type` to `Literal["directory", "menu", "button"]`, reject `button` parents, validate `Department.leader_user_id` is an active tenant member with active `User`, and escape SQL LIKE wildcards across all 5 routes. |
| **G8** | **P2** | Make `POST /users/import` catch quota `HTTPException` per row instead of aborting mid-file; export `ICON_CATALOG` from `icon-map.tsx` for Menu Icon Picker. |
