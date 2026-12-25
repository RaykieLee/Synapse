import argparse
import logging
import time
import uuid

from sqlmodel import Session, select

from app.core.database import engine
from app.platform.application.directory_sync import (
    DirectorySyncRequestError,
    enqueue_directory_sync,
)
from app.platform.application.directory_worker import run_directory_worker_once
from app.platform.core.identity_models import SocialClient
from app.platform.tenant_uow import PlatformTenantUnitOfWork

logger = logging.getLogger(__name__)


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage directory synchronization")
    commands = parser.add_subparsers(dest="command", required=True)
    worker = commands.add_parser("worker")
    worker.add_argument("--once", action="store_true")
    worker.add_argument("--poll-seconds", type=float, default=10.0)
    for command in ("enqueue", "preview", "apply"):
        enqueue = commands.add_parser(command)
        enqueue.add_argument("--tenant-id", required=True, type=uuid.UUID)
        enqueue.add_argument("--connection-id", required=True, type=uuid.UUID)
        enqueue.add_argument("--idempotency-key")
        if command in {"enqueue", "apply"}:
            enqueue.add_argument(
                "--mode",
                choices=("preview", "apply"),
                default="preview" if command == "enqueue" else "apply",
            )
        if command == "apply" or command == "enqueue":
            enqueue.add_argument("--preview-id", type=uuid.UUID)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if args.command == "worker":
        _run_worker(once=args.once, poll_seconds=args.poll_seconds)
        return
    if args.command == "preview":
        mode = "preview"
    else:
        mode = args.mode
    preview_id = getattr(args, "preview_id", None)
    if mode == "apply" and preview_id is None:
        parser.error("--preview-id is required when mode is apply")
    _enqueue(
        tenant_id=args.tenant_id,
        connection_id=args.connection_id,
        mode=mode,
        preview_id=preview_id,
        idempotency_key=args.idempotency_key,
    )


def _run_worker(*, once: bool, poll_seconds: float) -> None:
    while True:
        completed = run_directory_worker_once()
        if once:
            logger.info("directory worker processed %s run(s)", completed)
            return
        if completed == 0:
            time.sleep(max(1.0, poll_seconds))


def _enqueue(
    *,
    tenant_id: uuid.UUID,
    connection_id: uuid.UUID,
    mode: str,
    preview_id: uuid.UUID | None,
    idempotency_key: str | None,
) -> None:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, tenant_id):
        connection = session.exec(
            select(SocialClient).where(
                SocialClient.id == connection_id,
                SocialClient.tenant_id == tenant_id,
            )
        ).first()
        if connection is None:
            raise SystemExit("Connection not found in the requested tenant")
        try:
            run = enqueue_directory_sync(
                session,
                connection,
                mode=mode,
                preview_id=preview_id,
                idempotency_key=idempotency_key,
            )
        except DirectorySyncRequestError as exc:
            raise SystemExit(f"{exc.code}: {exc.message}") from None
        session.commit()
        logger.info(
            "directory run accepted id=%s mode=%s status=%s",
            run.id,
            run.mode,
            run.status,
        )


if __name__ == "__main__":
    main()
