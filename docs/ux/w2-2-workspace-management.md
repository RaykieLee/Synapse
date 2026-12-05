# W2.2 UX & Frontend/Backend Contract Specification: Workspace & Membership Management

> **Branch**: `feat/fast-vben-platform`  
> **Scope**: Wave 2.2 ONLY — Workspace Directory (`/workspaces`), Workspace CRUD / Archive / Restore, Workspace Members Management (`/workspaces/$workspaceId/members`), and Ownership Transfer  
> **Authority**: Identity, isolation, and error-envelope rules follow `docs/tenancy-contract.md` and `docs/tenant-optimization-principles-and-gap-review.md` (§2, §3, §7).  
> **Reviewer**: Independent UX Reviewer (`ux-reviewer`, 2026-12-05)

---

## 1. Information Architecture & Scope Boundaries

| View / Surface | Route | Scope Layer | Purpose |
| --- | --- | --- | --- |
| **Workspace Directory** | `/workspaces` | Tenant Scope (user's memberships in current Tenant) | Discover, filter, create, edit, archive/restore workspaces, and quick-enter a workspace |
| **Workspace Members** | `/workspaces/$workspaceId/members` | Tenant-level administration of a specific Workspace | List/search/filter members, add tenant members, update roles/status, soft-remove members, transfer ownership |
| **Dual Switcher Entry** | Sidebar `DualSwitcher` footer | App Shell | Quick link `"Manage workspaces"` → `/workspaces` |
| **Active Workspace Home** | `/w/$workspaceId` (→ `/w/$workspaceId/items`) | Workspace Scope | Destination of quick **"Enter"** action |

### Key Decisions
1. **Dedicated Sub-Route `/workspaces/$workspaceId/members`** instead of nested drawer: preserves independent URL-backed search/status/pagination, avoids modal-over-drawer focus-trap issues at `390px`, enables deep-linking and breadcrumbs (`{Tenant} / Workspaces / {WorkspaceName} / Members`), and does NOT silently mutate `DualSwitcher`'s active working workspace.
2. **Strict Scope Boundaries**: Platform `is_superuser` / Tenant `admin` does NOT imply workspace membership; Workspace `owner`/`admin` does NOT imply Tenant RBAC.
3. **Header-Path Alignment (`X-Workspace-ID`)**: All per-workspace requests from `/workspaces` and `/workspaces/$workspaceId/members` MUST pass `workspaceId: targetWorkspaceId` (the row/route ID, never `useContextStore.workspaceId`) to prevent `400 CONTEXT_MISMATCH`.

---

## 2. Core User Flows & Interaction States

### 2.1 Workspace Directory (`/workspaces`)
- **URL Search Schema**: `{ keyword?: string, include_archived?: boolean, page?: number (default 1), page_size?: number (10|20|50, default 20) }`. Any change to `keyword`, `include_archived`, or `page_size` resets `page=1`.
- **Include Archived Switch**: Always rendered (with helper text `"Shows archived workspaces where you are Owner or Admin"`) so an owner whose only workspace is archived can find and restore it.
- **Columns (Desktop `>= md`) / Cards (Mobile `< md`)**:
  1. Workspace (`icon`, `name`, `slug`, `Default` badge, `Current` badge, truncated `description`)
  2. Status (`Active` vs `Archived · Read-only` with icon + text)
  3. My Role (`Owner` / `Admin` / `Member` / `Viewer`)
  4. Members (`member_count` link to `/workspaces/$id/members`) & Items (`item_count` shown only when `item_count !== null`)
  5. Updated timestamp
  6. Actions: **Enter / Open / View (Read-only)**, **Members** (all active members), **Edit** (`owner|admin` on `active`), **Archive** / **Restore** (`owner|admin`).
- **Quick Enter**: Updates `context-store.workspaceId`, persists `recentWorkspaceId` (only when `active`), purges previous workspace cache, announces via `aria-live`, and navigates to `/w/$workspaceId`.
- **States**: Loading skeletons, `keepPreviousData` refetching, empty (0 workspaces vs 0 filter matches + Reset), inline `role="alert"` error with Retry.

### 2.2 Create / Edit / Archive / Restore Workspace Dialogs
- **Create**: `name` (required, trimmed 1–100), `slug` (auto-derived lowercase ASCII until touched, live preview `{tenant.code}/{slug}`, immutability note), curated `icon` picker (`role="radiogroup"`), `description` (0–500 with counter). Dirty-close guard, `409 SLUG_CONFLICT` inline on `slug`, toast with quick **`Enter`** CTA on success.
- **Edit** (`owner|admin`, `active` only): `slug` read-only; explicit `null` when clearing `icon`/`description`; `409 WORKSPACE_INACTIVE` preserves draft & refreshes list.
- **Archive**: `AlertDialog` detailing read-only lockdown + Member/Viewer visibility impact + conditional default-workspace & currently-active callouts.
- **Restore**: `AlertDialog` confirming re-enabled writes & visibility.

### 2.3 Workspace Members (`/workspaces/$workspaceId/members`)
- **URL Search Schema**: `{ keyword?: string, status?: 'all'|'active'|'suspended'|'removed' (default 'all'), page?: number, page_size?: number }`.
- **Header & Banners**: Back link to `/workspaces`, workspace identity bar, **Archived Read-Only Banner** when archived (disables all writes), and concise **Scope Boundary Callout** (removing/suspending here doesn't affect tenant/global account; tenant suspension immediately revokes workspace access without auto-restore on rejoin).
- **Add Member Dialog (No Raw UUID Input)**: Searchable tenant user combobox powered by **`GET /api/v1/workspaces/{workspaceId}/member-candidates`** (G1), showing `full_name`, `email`, and existing workspace status pills (`Already active`, `Suspended — will reactivate`, `Previously removed — will re-add`), plus role selector filtered by actor role (`admin` cannot assign `owner`).
- **Role Change / Suspend / Soft-Remove**:
  - Proactive last-active-owner lock using `workspace.active_owner_count <= 1` (G2) + server `409 LAST_OWNER_REQUIRED` safety net.
  - Self-demotion confirmation dialog; soft-remove confirmation dialog (self-removal purges workspace cache, clears matching `activeWorkspaceId`/recent entry, navigates to `/workspaces`).
- **Transfer Ownership Dialog** (`owner` only, `active` only):
  - Server-backed active-member picker (`GET /workspaces/{id}/members?status=active&keyword=...`, excluding self).
  - Explicit amber impact warning + required checkbox `"I understand that my role will be demoted to Admin immediately"`.
  - On success: updates `workspace-detail` (`my_role: 'admin'`) and invalidates `workspace-members` & `workspaces`.

---

## 3. Role Matrix & Error / Cache Invalidation

### Role Matrix
- `owner`: view active+archived, edit/archive/restore, manage all roles (except last active owner), transfer ownership.
- `admin`: view active+archived, edit/archive/restore, manage `admin|member|viewer` (cannot assign/edit/remove `owner`, cannot transfer ownership).
- `member` / `viewer`: view active workspaces & members read-only; cannot edit/archive/manage members.
- Any active tenant member can create a new workspace (`POST /workspaces`) and becomes its initial `owner`.

### Cache Keys & Invalidation
- Directory & `DualSwitcher`: `['synapse', actorId, tenantId, 'tenant', 'workspaces', ...]`
- Detail: `['synapse', actorId, tenantId, workspaceId, 'workspace-detail']`
- Members: `['synapse', actorId, tenantId, workspaceId, 'workspace-members', ...]`
- Candidates: `['synapse', actorId, tenantId, workspaceId, 'workspace-member-candidates', ...]`
- Mutations invalidate affected prefixes cleanly; target-user `TARGET_TENANT_MEMBERSHIP_INACTIVE` (G4) displays an inline dialog error and **never** revokes the actor's session/workspace cache.

---

## 4. Mobile (`390px`) & Accessibility

- Zero horizontal overflow at `390px`: `< md` renders stacked Workspace Cards & Member Cards; dialogs use `max-w-[calc(100vw-1rem)] max-h-[90dvh]` scrollable body; touch targets `>= 44×44px`.
- WAI-ARIA `combobox`/`listbox` for user pickers, `radiogroup` for icon picker, Radix focus trap/restoration, `role="alert"` (no duplicate toast on form alerts), polite `aria-live` announcements, non-color status/role badges, `zh-CN` & `en-US` parity.

---

## 5. Backend/Frontend Contract Gaps Resolved in W2.2

| ID | Priority | Resolution |
| --- | --- | --- |
| **G1** | **P0** | Add `GET /api/v1/workspaces/{workspace_id}/member-candidates?keyword=&page=1&page_size=20` authorized by `WorkspaceRole.OWNER \| ADMIN`, returning `{ user_id, email, full_name, avatar_url, existing_role, existing_status }` for active tenant members. |
| **G2** | **P1** | Add `active_owner_count: int` to `WorkspacePublic`. |
| **G3** | **P1** | Map `WORKSPACE_MEMBER_NOT_FOUND`, `WORKSPACE_TRANSFER_SELF_NOT_ALLOWED`, and `WORKSPACE_MEMBER_NOT_ACTIVE` in `apps/api/app/main.py`. |
| **G4** | **P1** | Return distinct `TARGET_TENANT_MEMBERSHIP_INACTIVE` (`400`/`409`) when a target user in `upsert_workspace_member` / `transfer_workspace_ownership` lacks active tenant membership (never reusing actor `MEMBERSHIP_INACTIVE`). |
| **G5** | **P1** | Strip & reject whitespace-only `WorkspaceCreate.name` / `WorkspaceUpdate.name` via Pydantic `@field_validator`. |
| **G6** | **P2** | Expand `apps/web/src/modules/platform/api/workspaces.ts`, resolve `/workspaces/$workspaceId/members` breadcrumb in `AppShell`, and add `"Manage workspaces"` link in `DualSwitcher`. |
| **G7** | **P2** | Archiving `is_default` workspace remains permitted with an explicit default-workspace confirmation warning. |
| **G8** | **P2** | Gate `/workspaces` actions on backend-truthful `my_role` + `status` (do not block `/workspaces` on client-only `workspace:list` permission code). |
