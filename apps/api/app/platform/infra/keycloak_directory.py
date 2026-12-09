from __future__ import annotations

import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from urllib.parse import quote

import httpx
from email_validator import EmailNotValidError, validate_email

from app.platform.core.external_identity_contracts import (
    DirectoryIssue,
    DirectorySnapshot,
    ExternalDepartment,
    ExternalIdentityError,
    ExternalPerson,
    ExternalPost,
)
from app.platform.public_api import get_sensitive_value_protector

_PAGE_SIZE = 100
_MAX_RETRIES = 3
_TIMEOUT_SECONDS = 20.0


class KeycloakAdminClient:
    def __init__(
        self,
        connection: Any,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.connection = connection
        issuer = str(getattr(connection, "issuer", "") or "").rstrip("/")
        if not issuer:
            raise ExternalIdentityError(
                "KEYCLOAK_CONFIG_INVALID", "Keycloak issuer is not configured"
            )
        self._realm_url = issuer
        self._admin_url = (
            f"{issuer.rsplit('/realms/', 1)[0]}/admin/realms/{quote(issuer.rsplit('/realms/', 1)[-1], safe='')}"
            if "/realms/" in issuer
            else ""
        )
        if not self._admin_url:
            raise ExternalIdentityError(
                "KEYCLOAK_CONFIG_INVALID", "Keycloak realm issuer is invalid"
            )
        self._client_id, self._client_secret = self._credentials()
        if not self._client_id or not self._client_secret:
            raise ExternalIdentityError(
                "KEYCLOAK_CREDENTIALS_MISSING",
                "Keycloak directory credentials are not configured",
            )
        self._client = httpx.Client(
            transport=transport,
            timeout=_TIMEOUT_SECONDS,
            follow_redirects=False,
        )
        self._token = ""
        self._token_expires_at = 0.0
        self._token_lock = threading.Lock()

    def close(self) -> None:
        self._client.close()

    def test_connection(self) -> None:
        self._request_json(
            "GET",
            "/users",
            params={"first": 0, "max": 1, "briefRepresentation": "false"},
        )
        self._request_json("GET", "/groups", params={"first": 0, "max": 1})

    def read_person(self, subject: str) -> ExternalPerson:
        user = self._request_json("GET", f"/users/{quote(subject, safe='')}")
        if not isinstance(user, dict):
            raise ExternalIdentityError(
                "KEYCLOAK_PERSON_INVALID", "Keycloak user record is invalid"
            )
        departments, issue = self._read_user_departments(user)
        person = self._person(user, departments)
        if issue:
            person = ExternalPerson(
                **{
                    **person.__dict__,
                    "issue_codes": (*person.issue_codes, issue),
                }
            )
        return person

    def collect(self) -> DirectorySnapshot:
        issues: list[DirectoryIssue] = []
        departments, group_ids, group_issues = self._collect_groups()
        issues.extend(group_issues)
        users = self._get_all("/users")
        with ThreadPoolExecutor(max_workers=4) as executor:
            department_results = list(executor.map(self._read_user_departments, users))
        people: list[ExternalPerson] = []
        for user, (department_ids, issue) in zip(
            users, department_results, strict=True
        ):
            person = self._person(user, department_ids)
            people.append(person)
            if issue:
                issues.append(
                    DirectoryIssue(
                        object_type="user",
                        external_id=person.external_id,
                        code=issue,
                        message="User department membership could not be fully resolved",
                    )
                )
            if person.issue_codes:
                for code in person.issue_codes:
                    issues.append(
                        DirectoryIssue(
                            object_type="user",
                            external_id=person.external_id,
                            code=code,
                            message="User attributes need review",
                        )
                    )
        known_group_ids = set(group_ids)
        for person in people:
            unknown = set(person.department_ids) - known_group_ids
            if unknown:
                issues.append(
                    DirectoryIssue(
                        object_type="user",
                        external_id=person.external_id,
                        code="KEYCLOAK_DEPARTMENT_UNKNOWN",
                        message="User references a department missing from the snapshot",
                    )
                )
        post_names: dict[str, str] = {}
        conflicting_post_ids: set[str] = set()
        for person in people:
            for post in person.posts:
                previous_name = post_names.setdefault(post.external_id, post.name)
                if previous_name != post.name:
                    conflicting_post_ids.add(post.external_id)
        issues.extend(
            DirectoryIssue(
                object_type="post",
                external_id=external_id,
                code="KEYCLOAK_POST_NAME_CONFLICT",
                message="More than one post name uses the same external post identifier",
            )
            for external_id in sorted(conflicting_post_ids)
        )
        return DirectorySnapshot(
            departments=tuple(departments),
            people=tuple(people),
            issues=tuple(issues),
            complete=not any(
                issue.code == "KEYCLOAK_DEPARTMENT_ID_DUPLICATE" for issue in issues
            ),
        )

    def _credentials(self) -> tuple[str, str]:
        connection = self.connection
        if getattr(connection, "sync_use_login_credentials", True):
            client_id = getattr(connection, "client_id", None)
            secret = getattr(connection, "client_secret", None)
        else:
            client_id = getattr(connection, "sync_client_id", None)
            secret = getattr(connection, "sync_client_secret", None)
        if secret:
            try:
                secret = get_sensitive_value_protector().decrypt(secret)
            except Exception:
                raise ExternalIdentityError(
                    "KEYCLOAK_CREDENTIALS_INVALID",
                    "Directory credentials could not be decrypted",
                ) from None
        return str(client_id or ""), str(secret or "")

    def _access_token(self, *, force: bool = False) -> str:
        with self._token_lock:
            if not force and self._token and time.monotonic() < self._token_expires_at:
                return self._token
            for attempt in range(_MAX_RETRIES + 1):
                try:
                    response = self._client.post(
                        f"{self._realm_url}/protocol/openid-connect/token",
                        data={
                            "grant_type": "client_credentials",
                            "client_id": self._client_id,
                            "client_secret": self._client_secret,
                        },
                    )
                except httpx.HTTPError:
                    if attempt == _MAX_RETRIES:
                        raise ExternalIdentityError(
                            "KEYCLOAK_UNAVAILABLE",
                            "Keycloak directory is unavailable",
                            status_code=503,
                        ) from None
                    time.sleep(min(0.25 * (2**attempt), 2.0))
                    continue
                if response.status_code == 403:
                    raise ExternalIdentityError(
                        "KEYCLOAK_FORBIDDEN",
                        "Keycloak denied directory access",
                        status_code=403,
                    )
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt == _MAX_RETRIES:
                        raise ExternalIdentityError(
                            "KEYCLOAK_AUTH_FAILED",
                            "Keycloak directory authentication failed",
                            status_code=502,
                        )
                    retry_after = response.headers.get("Retry-After", "")
                    delay = (
                        float(retry_after)
                        if retry_after.isdigit()
                        else 0.25 * (2**attempt)
                    )
                    time.sleep(min(delay, 3.0))
                    continue
                if response.status_code >= 400:
                    raise ExternalIdentityError(
                        "KEYCLOAK_AUTH_FAILED",
                        "Keycloak directory authentication failed",
                        status_code=502,
                    )
                try:
                    payload = response.json()
                    token = payload["access_token"]
                    lifetime = float(payload.get("expires_in", 60))
                except (ValueError, TypeError, KeyError):
                    raise ExternalIdentityError(
                        "KEYCLOAK_AUTH_FAILED",
                        "Keycloak directory authentication failed",
                        status_code=502,
                    ) from None
                if not isinstance(token, str) or not token:
                    raise ExternalIdentityError(
                        "KEYCLOAK_AUTH_FAILED",
                        "Keycloak directory authentication failed",
                        status_code=502,
                    )
                self._token = token
                self._token_expires_at = time.monotonic() + max(1.0, lifetime - 10.0)
                return token
            raise ExternalIdentityError(
                "KEYCLOAK_AUTH_FAILED",
                "Keycloak directory authentication failed",
                status_code=502,
            )

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
    ) -> Any:
        auth_retry = False
        for attempt in range(_MAX_RETRIES + 1):
            token = self._access_token()
            try:
                response = self._client.request(
                    method,
                    f"{self._admin_url}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {token}"},
                )
            except httpx.HTTPError:
                if attempt == _MAX_RETRIES:
                    raise ExternalIdentityError(
                        "KEYCLOAK_UNAVAILABLE",
                        "Keycloak directory is unavailable",
                        status_code=503,
                    ) from None
                time.sleep(min(0.25 * (2**attempt), 2.0))
                continue
            if response.status_code == 401 and not auth_retry:
                self._access_token(force=True)
                auth_retry = True
                continue
            if response.status_code == 403:
                raise ExternalIdentityError(
                    "KEYCLOAK_FORBIDDEN",
                    "Keycloak denied directory access",
                    status_code=403,
                )
            if response.status_code == 429:
                if attempt == _MAX_RETRIES:
                    raise ExternalIdentityError(
                        "KEYCLOAK_RATE_LIMITED",
                        "Keycloak directory is rate limited",
                        status_code=503,
                    )
                retry_after = response.headers.get("Retry-After", "")
                delay = (
                    float(retry_after) if retry_after.isdigit() else 0.25 * (2**attempt)
                )
                time.sleep(min(delay, 3.0))
                continue
            if response.status_code >= 500 and attempt < _MAX_RETRIES:
                time.sleep(min(0.25 * (2**attempt), 2.0))
                continue
            if response.status_code == 404:
                raise ExternalIdentityError(
                    "KEYCLOAK_OBJECT_NOT_FOUND",
                    "Keycloak directory object was not found",
                    status_code=404,
                )
            if response.status_code >= 400:
                raise ExternalIdentityError(
                    "KEYCLOAK_REQUEST_FAILED",
                    "Keycloak directory request failed",
                    status_code=502,
                )
            if response.status_code == 204:
                return None
            try:
                return response.json()
            except ValueError:
                raise ExternalIdentityError(
                    "KEYCLOAK_RESPONSE_INVALID",
                    "Keycloak directory response is invalid",
                    status_code=502,
                ) from None
        raise ExternalIdentityError(
            "KEYCLOAK_UNAVAILABLE", "Keycloak directory is unavailable", status_code=503
        )

    def _get_all(self, path: str) -> list[dict[str, Any]]:
        values: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        first = 0
        while True:
            page = self._request_json(
                "GET",
                path,
                params={
                    "first": first,
                    "max": _PAGE_SIZE,
                    "briefRepresentation": "false",
                },
            )
            if not isinstance(page, list):
                raise ExternalIdentityError(
                    "KEYCLOAK_RESPONSE_INVALID",
                    "Keycloak directory page is invalid",
                    status_code=502,
                )
            if any(not isinstance(row, dict) for row in page):
                raise ExternalIdentityError(
                    "KEYCLOAK_RESPONSE_INVALID",
                    "Keycloak directory page contains invalid objects",
                    status_code=502,
                )
            rows = page
            identifiers = [str(row["id"]) for row in rows if row.get("id")]
            if (
                len(identifiers) != len(rows)
                or len(set(identifiers)) != len(identifiers)
                or seen_ids.intersection(identifiers)
            ):
                raise ExternalIdentityError(
                    "KEYCLOAK_PAGE_UNSTABLE",
                    "Directory pagination returned duplicate or missing identifiers",
                    status_code=502,
                )
            seen_ids.update(identifiers)
            values.extend(rows)
            if len(rows) < _PAGE_SIZE:
                return values
            first += len(rows)

    def _collect_groups(
        self,
    ) -> tuple[list[ExternalDepartment], dict[str, str], list[DirectoryIssue]]:
        departments: list[ExternalDepartment] = []
        group_ids: dict[str, str] = {}
        issues: list[DirectoryIssue] = []
        queue: deque[tuple[str, str | None]] = deque(
            (group_id, None) for group_id in self._group_page("/groups")
        )
        visited: set[str] = set()
        while queue:
            group_id, parent_id = queue.popleft()
            if group_id in visited:
                continue
            visited.add(group_id)
            group = self._request_json("GET", f"/groups/{quote(group_id, safe='')}")
            if not isinstance(group, dict):
                raise ExternalIdentityError(
                    "KEYCLOAK_RESPONSE_INVALID",
                    "Keycloak group is invalid",
                    status_code=502,
                )
            attributes = group.get("attributes")
            attributes = attributes if isinstance(attributes, dict) else {}
            external_id = self._first(attributes.get("oa_dept_id"))
            if not external_id:
                issues.append(
                    DirectoryIssue(
                        object_type="department",
                        external_id=group_id,
                        code="KEYCLOAK_DEPARTMENT_ID_MISSING",
                        message="Department has no OA department identifier",
                    )
                )
            else:
                existing_group_id = group_ids.get(external_id)
                if existing_group_id and existing_group_id != group_id:
                    issues.append(
                        DirectoryIssue(
                            object_type="department",
                            external_id=external_id,
                            code="KEYCLOAK_DEPARTMENT_ID_DUPLICATE",
                            message="More than one Keycloak group uses this OA department identifier",
                        )
                    )
                    queue.extend(
                        (child_id, group_id)
                        for child_id in self._group_page(
                            f"/groups/{quote(group_id, safe='')}/children"
                        )
                    )
                    continue
                group_ids[external_id] = group_id
                parent_external_id = next(
                    (
                        item.external_id
                        for item in departments
                        if item.remote_id == parent_id
                    ),
                    None,
                )
                departments.append(
                    ExternalDepartment(
                        external_id=external_id,
                        remote_id=group_id,
                        name=str(group.get("name") or external_id),
                        parent_external_id=parent_external_id,
                        sort=int(
                            self._first(attributes.get("sort_order"))
                            or group.get("sort", 0)
                            or 0
                        ),
                        enabled=True,
                        source_profile=self._source_profile(
                            attributes, department=True
                        ),
                    )
                )
            children = self._group_page(f"/groups/{quote(group_id, safe='')}/children")
            queue.extend((child_id, group_id) for child_id in children)
        return departments, group_ids, issues

    def _group_page(self, path: str) -> list[str]:
        rows = self._get_all(path)
        return [str(row["id"]) for row in rows if row.get("id")]

    def _read_user_departments(
        self, user: dict[str, Any]
    ) -> tuple[tuple[str, ...], str | None]:
        user_id = str(user.get("id") or "")
        if not user_id:
            return (), "KEYCLOAK_USER_ID_MISSING"
        groups = self._get_all(f"/users/{quote(user_id, safe='')}/groups")
        attributes = user.get("attributes")
        attributes = attributes if isinstance(attributes, dict) else {}
        department_ids = set()
        for group in groups:
            if "attributes" not in group and group.get("id"):
                group = self._request_json(
                    "GET", f"/groups/{quote(str(group['id']), safe='')}"
                )
            department_id = self._first(
                (group.get("attributes") or {}).get("oa_dept_id")
            )
            if department_id:
                department_ids.add(department_id)
        department_ids.discard(None)
        main_id = self._first(attributes.get("oa_main_dept_id")) or self._first(
            attributes.get("oa_dept_id")
        )
        if main_id:
            department_ids.add(main_id)
        return tuple(sorted(department_ids)), None

    def _person(
        self, user: dict[str, Any], department_ids: tuple[str, ...]
    ) -> ExternalPerson:
        attributes = user.get("attributes")
        attributes = attributes if isinstance(attributes, dict) else {}
        user_id = str(user.get("id") or "")
        posts_ids = self._strings(attributes.get("oa_post_ids"))
        post_names = self._strings(attributes.get("oa_post_names"))
        issue_codes: list[str] = []
        posts_valid = (
            len(posts_ids) == len(post_names) and all(posts_ids) and all(post_names)
        )
        if not posts_valid:
            issue_codes.append("KEYCLOAK_POST_ARRAY_MISMATCH")
        posts = (
            tuple(
                ExternalPost(external_id=post_id, name=post_names[index])
                for index, post_id in enumerate(posts_ids[: len(post_names)])
            )
            if posts_valid
            else ()
        )
        source = (
            self._first(attributes.get("sync_source"))
            or self._first(attributes.get("source"))
            or self._first(attributes.get("oa_source"))
        )
        required_source = getattr(self.connection, "required_source", None)
        if required_source and (source or "").casefold() != required_source.casefold():
            issue_codes.append("KEYCLOAK_SOURCE_MISMATCH")
        enabled = user.get("enabled") is not False
        display_name = self._first(attributes.get("name")) or " ".join(
            str(value).strip()
            for value in (user.get("firstName"), user.get("lastName"))
            if value and str(value).strip() and str(value).strip() != "-"
        )
        email = str(user["email"]).strip() if user.get("email") else None
        if email:
            try:
                email = validate_email(
                    email, check_deliverability=False
                ).normalized.lower()
            except EmailNotValidError:
                email = None
                issue_codes.append("EMAIL_INVALID")
        return ExternalPerson(
            external_id=user_id,
            subject=user_id,
            email=email,
            display_name=display_name
            or str(user.get("username") or "").strip()
            or None,
            username=str(user.get("username") or "") or None,
            user_no=self._first(attributes.get("user_no"))
            or self._first(attributes.get("oa_user_no")),
            enabled=enabled,
            source=source,
            primary_department_id=self._first(attributes.get("oa_main_dept_id"))
            or self._first(attributes.get("oa_dept_id")),
            department_ids=department_ids,
            posts=posts,
            issue_codes=tuple(issue_codes),
            mobile=self._first(attributes.get("phone"))
            or self._first(attributes.get("mobile")),
            source_profile=self._source_profile(attributes),
        )

    @classmethod
    def _source_profile(
        cls, attributes: dict[str, Any], *, department: bool = False
    ) -> dict[str, str]:
        from app.platform.core.external_identity_contracts import (
            DEPARTMENT_PROFILE_FIELDS,
            PERSON_PROFILE_FIELDS,
        )

        fields = DEPARTMENT_PROFILE_FIELDS if department else PERSON_PROFILE_FIELDS
        return {
            key: value
            for key in fields
            if (value := cls._first(attributes.get(key))) is not None
        }

    @staticmethod
    def _first(value: Any) -> str | None:
        if isinstance(value, list):
            value = value[0] if value else None
        if value is None:
            return None
        text = str(value).strip()
        return text or None

    @classmethod
    def _strings(cls, value: Any) -> tuple[str, ...]:
        values = (
            value if isinstance(value, list) else ([] if value is None else [value])
        )
        return tuple(cls._first(item) or "" for item in values)
