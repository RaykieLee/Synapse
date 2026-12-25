from datetime import UTC, datetime, timedelta
from functools import cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from croniter import CroniterBadCronError, CroniterBadDateError, croniter

from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError


@cache
def _iana_timezones() -> frozenset[str]:
    return frozenset(available_timezones())


def next_schedule_run(
    after: datetime, *, interval_minutes: int, cron_expr: str | None, timezone: str
) -> datetime:
    try:
        if timezone not in _iana_timezones():
            raise ZoneInfoNotFoundError(timezone)
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise AgentScopeValidationError(
            "无效的 IANA 时区", code="INVALID_SCHEDULE_TIMEZONE"
        ) from exc
    if cron_expr is None:
        return after.astimezone(UTC) + timedelta(minutes=interval_minutes)
    try:
        if len(cron_expr.split()) != 5:
            raise CroniterBadCronError("Five fields required")
        iterator = croniter(
            cron_expr, after.astimezone(zone), max_years_between_matches=8
        )
        # croniter moves an occurrence in a DST gap to the first valid
        # minute. Standard cron skips it unless that minute also matches.
        while True:
            candidate = iterator.get_next(datetime)
            if croniter.match(cron_expr, candidate.replace(tzinfo=None)):
                return candidate.astimezone(UTC)
    except (CroniterBadDateError, CroniterBadCronError, ValueError) as exc:
        raise AgentScopeValidationError(
            "请输入有可执行日期的五段 Cron 表达式", code="INVALID_SCHEDULE_CRON"
        ) from exc
