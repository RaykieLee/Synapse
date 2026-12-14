# Independent Verification Report: Model Gateway Vendor Catalog & Dynamic Model Discovery

- **Date**: 2026-12-14
- **Scope**: Synapse Model Gateway unified vendor catalog (`GET /gateway/vendor-catalog`), dynamic model discovery (`POST /gateway/providers/discover-models`, `POST /gateway/providers/{provider_id}/models/discover`), internal admin mirrors & proxy forwarding, SSRF/secret protection, cross-tenant isolation, RBAC, and `ProvidersPage` UI/UX.
- **Role**: Independent Verification Subagent (no product files modified).
- **Initial Verification Verdict**: **FAIL** (2 reproducible defects: **DEF-01**, **DEF-02**)
- **Re-Verification Verdict**: **PASS (within simulated/in-memory VM scope; live external provider credentials & PostgreSQL RLS live run remain pending real-environment acceptance)**

---

## 1. Initial Findings & Fix Re-Verification Summary

| ID | Severity | Area | Initial Defect | Fix Verified | Re-Verification Result |
| --- | --- | --- | --- | --- | --- |
| **DEF-01** | Medium (Contract Bug) | Backend error envelope ↔ Frontend `ApiError.code` | `_raise_http` in `control_plane_routes.py` & `internal_admin_routes.py` passed plain string `detail=exc.message`, dropping `GatewayHttpError.error_type`. `app/main.py` resolved HTTP 400 to `"code": "BAD_REQUEST"`, breaking `ProvidersPage.tsx` `err.code === "INVALID_UPSTREAM_URL"` / `"UPSTREAM_URL_BLOCKED"` localized error handling. | Inspected diff in both `control_plane_routes.py` and `internal_admin_routes.py`: `_raise_http` now passes `detail={"code": exc.error_type.upper(), "message": exc.message}` (preserved by `app/main.py:235-253` and `proxy_client.py:70-76`). | **PASS** — `test_control_plane_ssrf_and_invalid_url_return_stable_error_codes` passed (33/33 backend tests green). |
| **DEF-02** | Medium (UX / Keyboard Bug) | Frontend Radix Dialog `Escape` handling | Calling `e.preventDefault(); e.stopPropagation();` on React's synthetic `onKeyDown` on the discovery search `<Input>` did not stop `@radix-ui/react-dismissable-layer`'s native `document` `keydown` listener; pressing `Escape` while filtering closed the entire Add/Edit Provider dialog. | Inspected diff in `ProvidersPage.tsx`: added `discoverSearchInputRef` on the search `<Input>` and `onEscapeKeyDown` on `<DialogContent>` to call `event.preventDefault()` and `setDiscoverSearch("")` when `discoverSearch.length > 0` and the search input is focused. | **PASS** — `clears discovery search on Escape without closing the Radix Dialog` passed in real headless Google Chrome (10/10 browser tests green). |

---

## 2. API & UX Contract Audit

### Audited Product Files (Unmodified by Verifier)
- **Backend**:
  - `apps/api/app/core/config.py` (`GATEWAY_ALLOW_PRIVATE_UPSTREAM_DISCOVERY: bool = True`)
  - `apps/api/app/modules/gateway/domain/model_catalog.py`
  - `apps/api/app/modules/gateway/domain/context_analyzer.py`
  - `apps/api/app/modules/gateway/infrastructure/seed.py`
  - `apps/api/app/modules/gateway/application/schemas.py`
  - `apps/api/app/modules/gateway/application/admin_service.py`
  - `apps/api/app/modules/gateway/interfaces/control_plane_routes.py`
  - `apps/api/app/modules/gateway/interfaces/internal_admin_routes.py`
- **Frontend**:
  - `apps/web/src/modules/gateway/api/gateway.ts`
  - `apps/web/src/modules/gateway/lib/vendors.ts`
  - `apps/web/src/modules/gateway/lib/i18n.ts`
  - `apps/web/src/modules/gateway/GatewaySection.tsx`
  - `apps/web/src/modules/gateway/pages/ProvidersPage.tsx`
  - `apps/web/src/modules/gateway/pages/RoutingGroupsPage.tsx`

### Contract Alignment Summary
- `GET /api/v1/gateway/vendor-catalog` (`gateway:provider:list`) ↔ `GET /internal/admin/vendor-catalog` ↔ `gatewayApi.getVendorCatalog()`: **Aligned** (29 vendors, matching IDs/order between BE and FE fallback, `version: "2026.12"`, `litellm_version: "1.112.2"`, `model_details` limits, discovery flags).
- `POST /api/v1/gateway/providers/discover-models` (`gateway:provider:manage`) ↔ `POST /internal/admin/providers/discover-models` ↔ `gatewayApi.discoverModelsDraft()`: **Aligned**; registered BEFORE `/providers/{provider_id}` in both routers; proxy forwarding matches exact internal path.
- `POST /api/v1/gateway/providers/{provider_id}/models/discover` (`gateway:provider:manage`) ↔ `POST /internal/admin/providers/{provider_id}/models/discover` ↔ `gatewayApi.discoverProviderModels()`: **Aligned**; proxy forwarding matches exact internal path.
- Error envelope contract for HTTP 400 (`INVALID_UPSTREAM_URL`, `UPSTREAM_URL_BLOCKED`): **Aligned after DEF-01 fix** (both `control_plane_routes._raise_http` and `internal_admin_routes._raise_http` preserve structured `code`).
- Keyboard accessibility (`Escape` inside discovery search input): **Aligned after DEF-02 fix** (`onEscapeKeyDown` on `<DialogContent>`).
- Audit middleware safety: Verified `apps/api/app/platform/infra/audit.py` sets `request_summary=None` and `response_summary=None`, so draft `api_key` in request bodies is not persisted into `OperationLog`.

---

## 3. Repeatable Test Suites Created

1. `apps/api/tests/modules/test_gateway_model_discovery.py` (33 pytest cases)
2. `apps/web/src/modules/gateway/pages/ProvidersPage.test.tsx` (10 Vitest cases: 5 Node unit/SSR tests + 5 real-Chromium interactive browser tests)

---

## 4. Re-Verification Matrix & Evidence

### A. Static Analysis & Regression Checks

| Check | Command | Result | Evidence |
| --- | --- | --- | --- |
| Backend Ruff Lint | `apps/api/.venv/bin/ruff check apps/api/app/core/config.py apps/api/app/modules/gateway/ apps/api/tests/modules/test_gateway_model_discovery.py` | **PASS** | `All checks passed!` |
| Backend Non-PG Existing Gateway Unit Tests | `apps/api/.venv/bin/pytest apps/api/tests/modules/test_gateway.py -k "redaction or context_analyzer" -v` | **PASS** | `2 passed, 2 deselected` (0.28s) |
| Frontend TypeScript | `pnpm exec tsc -b` (in `apps/web`) | **PASS** | Exit code 0, 0 errors |
| Frontend ESLint | `pnpm exec eslint src/modules/gateway/{GatewaySection.tsx,api/gateway.ts,lib/i18n.ts,lib/vendors.ts,pages/ProvidersPage.tsx,pages/RoutingGroupsPage.tsx,pages/ProvidersPage.test.tsx}` | **PASS** | Exit code 0, 0 errors/warnings |
| Frontend Vitest (Node) | `pnpm test` (in `apps/web`) | **PASS** | `23 passed (23)` files, `116 passed | 5 skipped (121)` (5 browser-only tests auto-skipped in Node mode) |

### B. Backend Pytest Suite (`apps/api/tests/modules/test_gateway_model_discovery.py`)

Command:
```bash
POSTGRES_SERVER=localhost POSTGRES_USER=postgres FIRST_SUPERUSER=admin@example.com \
FIRST_SUPERUSER_PASSWORD=TestPassword123! SECRET_KEY=test-secret-key-for-unit-tests-only-32bytes \
apps/api/.venv/bin/pytest apps/api/tests/modules/test_gateway_model_discovery.py -v
```
Summary: **33 passed, 0 failed** (2.35s).

| Item | Mode | Status | Evidence |
| --- | --- | --- | --- |
| Vendor catalog (29 vendors, 2026 models, LiteLLM `1.112.2` limits, discovery flags) | Real local Python + LiteLLM | **PASS** | `test_vendor_catalog_structure_2026_models_and_litellm_limits` |
| `GET /internal/admin/vendor-catalog` auth (401 without secret, 200 with secret) | Real `standalone_gateway_app` `TestClient` | **PASS** | `test_internal_admin_vendor_catalog_endpoint` |
| `context_analyzer.lookup_context_window` (2026 models + `gpt-4o == 128_000`, `mock-local == 32_768`) | Real local Python + LiteLLM | **PASS** | `test_context_analyzer_lookup_2026_models_and_backwards_compatibility` |
| SSRF URL validation: bad schemes (`file://`, `ftp://`, `javascript:`), missing host, embedded `user:pass@`, invalid port | Real local validator | **PASS** | 7/7 parametrized cases (`INVALID_UPSTREAM_URL`) |
| SSRF URL validation: IMDS & link-local always blocked (`169.254.169.254`, `metadata.google.internal`, `100.100.100.200`, `[fe80::1]`, `0.0.0.0`, `[::ffff:169.254.169.254]`, `[fd00:ec2::254]`) even with `allow_private=True` | Real local validator | **PASS** | 7/7 parametrized cases (`UPSTREAM_URL_BLOCKED`) |
| SSRF private network policy (`127.0.0.1` allowed when `allow_private=True`; `127.0.0.1`/`localhost`/`10.0.0.5`/`192.168.1.10` blocked when `allow_private=False`) + DNS rebinding check | Real validator (DNS test uses monkeypatched `socket.getaddrinfo` — **SIMULATED**) | **PASS** | 2/2 tests passed |
| HTTP 302 redirect refusal (no redirect-based SSRF bypass) | **SIMULATED** (`httpx.MockTransport`) | **PASS** | `test_discovery_blocks_http_302_redirect_simulated` |
| OpenAI `/models` (`Authorization: Bearer`, `data[]` & root `[]`, dedup, recommended-first, LiteLLM enrichment) | **SIMULATED** (`httpx.MockTransport`) | **PASS** | `test_openai_discovery_data_and_root_array_dedup_order_and_limits_simulated` |
| Anthropic `/v1/models` (`x-api-key`, `anthropic-version: 2023-06-01`, no `/v1/v1/models` doubling, `display_name`) | **SIMULATED** (`httpx.MockTransport`) | **PASS** | 3/3 parametrized URL shapes passed |
| Gemini `/v1beta/models` (`x-goog-api-key` header, no `?key=` in URL, strips `models/`, filters non-`generateContent`, preserves token limits) | **SIMULATED** (`httpx.MockTransport`) | **PASS** | `test_gemini_discovery_header_auth_filters_embeddings_and_preserves_limits_simulated` |
| Ollama `/api/tags` + fallback to `/v1/models` | **SIMULATED** (`httpx.MockTransport`) | **PASS** | `test_ollama_discovery_tags_and_fallback_to_v1_models_simulated` |
| Mock protocol (`mock://`, `source == "mock"`) | Real local mock handler | **PASS** | `test_mock_protocol_discovery` |
| Graceful `catalog_fallback` (`UPSTREAM_UNSUPPORTED`, `NO_API_KEY`, `UPSTREAM_AUTH_FAILED` + secret scrubbing, `UPSTREAM_TIMEOUT`, `EMPTY_UPSTREAM_LIST`, `UPSTREAM_ERROR` 500, >2 MiB body cap) | **SIMULATED** (`httpx.MockTransport`) | **PASS** | `test_graceful_catalog_fallback_warning_codes_secret_scrubbing_and_size_limit_simulated` |
| Service credential isolation (`draft_key` un-echoed, `stored_key` masked) & cross-tenant 404 (both saved & draft-with-`provider_id`) | **SIMULATED** (in-memory SQLite + mocked `discover_upstream_models`) | **PASS** | `test_admin_service_credential_isolation_and_cross_tenant_404` |
| Route registration order (`/providers/discover-models` before `/providers/{provider_id}` in both routers) | Real FastAPI routers | **PASS** | `test_discover_models_route_registered_before_provider_id_in_both_routers` |
| Control-plane RBAC (`gateway:provider:list` -> 200 catalog, 403 discovery endpoints) | Real `app.main:app` with dep overrides | **PASS** | `test_control_plane_rbac_readonly_vs_manage` |
| Control-plane proxy mode forwarding for all 3 endpoints | Real `app.main:app` + **SIMULATED** `proxy_client.forward_json` | **PASS** | `test_control_plane_proxy_mode_forwards_all_three_endpoints` |
| Control-plane 400 error envelope top-level `code` (`INVALID_UPSTREAM_URL` / `UPSTREAM_URL_BLOCKED`) | Real `app.main:app` + `http_exception_handler` | **PASS** (DEF-01 fixed) | `test_control_plane_ssrf_and_invalid_url_return_stable_error_codes` |

### C. Frontend Real-Chromium Browser Suite (`ProvidersPage.test.tsx`)

Executed inside headless Google Chrome (`/usr/bin/google-chrome`) using `@vitest/browser-playwright` and `vitest-browser-react` with **SIMULATED** API responses (`vi.spyOn(api, ...)`):
Summary: **10 passed, 0 failed** (6.04s test time, 13.11s total).

| Item | Mode | Status | Evidence |
| --- | --- | --- | --- |
| `vendors.ts` (29 vendors, 2026 models, `normalizeVendorCatalogItem`, `inferVendorId`, `resolveChibiAvatar`) | Real module unit tests | **PASS** | 3/3 passed |
| `gatewayApi` endpoint paths, methods, JSON body, `AbortSignal` | **SIMULATED** (`fetch` mock) | **PASS** | 1/1 passed |
| `ProvidersPage` SSR smoke render | Real `renderToStaticMarkup` | **PASS** | 1/1 passed |
| Read-only RBAC hiding (`canManage = false` hides Add/Edit/Delete, shows `Read-only access`) | Real Chromium DOM | **PASS** | Passed (593ms) |
| Preset selection, offline catalog hint, upstream discovery, search filter + Clear filter, Merge (+1) preserving custom model, Replace all (2, removes 1), Stale notice | Real Chromium DOM (**SIMULATED** API) | **PASS** | Passed (2883ms) |
| Pressing `Escape` inside non-empty discovery search clears search without closing Radix Dialog | Real Chromium DOM (**SIMULATED** API) | **PASS** (DEF-02 fixed) | Passed (769ms) |
| Edit mode: unchanged endpoint calls `discoverProviderModels(id)` (stored key badge), modified `base_url` calls `discoverModelsDraft({ ..., provider_id })`, `catalog_fallback` warning + HTTP 400 / 403 alerts | Real Chromium DOM (**SIMULATED** API) | **PASS** | Passed (1115ms) |
| 390px narrow mobile viewport (`390x844`): zero horizontal overflow in Dialog & `>= 44px` touch target height on discovered model rows | Real Chromium DOM (**SIMULATED** API) | **PASS** | Passed (528ms) |

---

## 5. Limitations & Pending Real-Environment Acceptance

The following items could **not** be executed against live external dependencies in this VM and remain **PENDING REAL-ENVIRONMENT ACCEPTANCE**:

1. **Live External Upstream Providers (Real Credentials)**:
   - Live HTTPS calls against real OpenAI (`/v1/models`), Anthropic (`/v1/models`), Google Gemini (`/v1beta/models`), DeepSeek, DashScope, OpenRouter, and local Ollama (`/api/tags`) using real tenant API keys.
   - All outbound HTTP protocol tests in this verification used `httpx.MockTransport` (**SIMULATED**).
2. **PostgreSQL Row-Level Security (RLS) & Live Proxy Microservice E2E**:
   - No running PostgreSQL server is present in this VM; `test_gateway_model_discovery.py` verified cross-tenant service isolation against an in-memory SQLite session (`GatewayBase` with `schema_translate_map={"gateway": None}`) and disabled `audit_operation_middleware` DB writes.
   - Full live PostgreSQL RLS verification (`SET LOCAL app.tenant_id`, live `Synapse API -> proxy_client -> standalone_gateway_app` proxy stack with real JWT + RBAC DB rows) remains pending in a PostgreSQL-backed staging/local environment.
