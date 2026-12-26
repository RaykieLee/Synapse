from contextlib import contextmanager
from email.message import EmailMessage
from unittest.mock import Mock
from uuid import uuid4

from app.platform.application import mail_receive_worker as worker
from app.platform.infra.mail_models import MailAccount, MailReceiveState, ReceivedMail


def test_uidvalidity_reset_and_automatic_mail_do_not_enqueue(monkeypatch):
    tenant_id = uuid4()
    account = MailAccount(tenant_id=tenant_id)
    claim = worker.Claim(tenant_id, account, uuid4(), "test-mailbox")
    state = MailReceiveState(
        account_id=account.id,
        tenant_id=tenant_id,
        mailbox_key=claim.mailbox_key,
        uidvalidity=8,
        last_uid=20,
    )
    session = Mock()
    session.exec.return_value.first.return_value = None
    event = Mock()
    monkeypatch.setattr(worker, "enqueue_event", event)

    @contextmanager
    def leased(_claim):
        yield session, state

    def message(_connection, uid):
        mail = EmailMessage()
        mail["From"] = "sender@example.test"
        mail["To"] = "employee@example.test"
        mail["Subject"] = f"Message {uid}"
        if uid == 3:
            mail["Auto-Submitted"] = "auto-replied"
        mail.set_content("Local fixture")
        return mail.as_bytes()

    monkeypatch.setattr(worker, "_leased", leased)
    monkeypatch.setattr(worker, "_fetch", message)
    connection = Mock()
    monkeypatch.setattr(worker, "_mailbox_numbers", lambda _: (9, 3))
    connection.uid.return_value = ("OK", [b"1 2"])
    assert worker._sync(claim, connection) == (2, 0, False)
    event.assert_not_called()
    assert state.uidvalidity == 9
    assert state.historical_through_uid == state.last_uid == 2

    monkeypatch.setattr(worker, "_mailbox_numbers", lambda _: (9, 5))
    connection.uid.return_value = ("OK", [b"3 4"])
    assert worker._sync(claim, connection) == (2, 0, False)
    rows = [call.args[0] for call in session.add.call_args_list]
    assert all(isinstance(row, ReceivedMail) for row in rows)
    assert [(row.uid, row.historical, row.automatic) for row in rows] == [
        (1, True, False),
        (2, True, False),
        (3, False, True),
        (4, False, False),
    ]
    event.assert_called_once()
    assert event.call_args.kwargs["payload"]["mail_id"] == str(rows[-1].id)
