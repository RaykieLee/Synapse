"""Validated rule definitions and deterministic matching."""

import uuid
from email.utils import getaddresses
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.platform.public_api.mail import WorkspaceMailSnapshot


class MailCondition(BaseModel):
    field: Literal["sender", "recipient", "subject", "body", "attachment"]
    operator: Literal["contains", "equals"]
    value: str = Field(min_length=1, max_length=240)

    @field_validator("value")
    @classmethod
    def clean_value(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Condition value cannot be blank")
        return value


class MailRuleConfig(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    account_id: uuid.UUID
    match_mode: Literal["all", "any"] = "all"
    conditions: list[MailCondition] = Field(min_length=1, max_length=20)
    instruction: str = Field(min_length=1, max_length=4000)
    session_mode: Literal["per_message", "per_thread"] = "per_message"
    daily_limit: int = Field(default=20, ge=1, le=100)

    @field_validator("name", "instruction")
    @classmethod
    def clean_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Rule text cannot be blank")
        return value


def match_mail_rule(
    rule: MailRuleConfig, mail: WorkspaceMailSnapshot
) -> tuple[bool, list[bool]]:
    values = {
        "sender": (mail.sender,),
        "recipient": tuple(address for _, address in getaddresses([mail.recipients])),
        "subject": (mail.subject,),
        "body": (mail.body,),
        "attachment": mail.attachment_names,
    }
    checks = []
    for condition in rule.conditions:
        needle = condition.value.casefold()
        checks.append(
            any(
                needle == item.casefold()
                if condition.operator == "equals"
                else needle in item.casefold()
                for item in values[condition.field]
            )
        )
    matched = all(checks) if rule.match_mode == "all" else any(checks)
    return rule.account_id == mail.account_id and matched, checks
