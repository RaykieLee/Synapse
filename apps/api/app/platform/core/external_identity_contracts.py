from dataclasses import dataclass


@dataclass(frozen=True)
class ExternalPost:
    external_id: str
    name: str


@dataclass(frozen=True)
class ExternalPerson:
    external_id: str
    subject: str
    email: str | None
    display_name: str | None
    username: str | None = None
    user_no: str | None = None
    enabled: bool = True
    source: str | None = None
    primary_department_id: str | None = None
    department_ids: tuple[str, ...] = ()
    posts: tuple[ExternalPost, ...] = ()
    issue_codes: tuple[str, ...] = ()


@dataclass(frozen=True)
class ExternalDepartment:
    external_id: str
    remote_id: str
    name: str
    parent_external_id: str | None = None
    sort: int = 0
    enabled: bool = True


@dataclass(frozen=True)
class DirectoryIssue:
    object_type: str
    external_id: str
    code: str
    message: str


@dataclass(frozen=True)
class DirectorySnapshot:
    departments: tuple[ExternalDepartment, ...] = ()
    people: tuple[ExternalPerson, ...] = ()
    issues: tuple[DirectoryIssue, ...] = ()
    complete: bool = True


class ExternalIdentityError(Exception):
    def __init__(self, code: str, message: str, *, status_code: int = 400) -> None:
        self.code = code
        self.message = message
        self.status_code = status_code
        super().__init__(message)
