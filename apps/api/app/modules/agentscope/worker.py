import argparse
import asyncio
import logging
import signal
from time import monotonic
from uuid import UUID

from app.modules.access import get_runtime_manifest
from app.modules.agentscope.application.run_state import RunOutcome
from app.modules.agentscope.infrastructure.models import AgentRun
from app.modules.agentscope.infrastructure.repository import claim_run, persist_progress
from app.modules.agentscope.infrastructure.runtime import execute_run

logger = logging.getLogger(__name__)


class LeaseLost(Exception):
    pass


async def run_claimed(run: AgentRun, lease_id: UUID) -> None:
    events: list[tuple[str, dict]] = []
    last_flush = monotonic()

    async def emit(kind: str, data: dict) -> None:
        nonlocal last_flush
        if (
            kind == "text"
            and events
            and events[-1][0] == "text"
            and events[-1][1]["reply_id"] == data["reply_id"]
        ):
            events[-1][1]["text"] += data["text"]
        else:
            events.append((kind, data))
        if kind != "text" or monotonic() - last_flush >= 0.4:
            if not await asyncio.to_thread(
                persist_progress, run, lease_id, events=events
            ):
                raise LeaseLost
            events.clear()
            last_flush = monotonic()

    async def monitor() -> None:
        while True:
            await asyncio.sleep(2)
            if not await asyncio.to_thread(
                persist_progress, run, lease_id, heartbeat=True
            ):
                return

    task = asyncio.create_task(execute_run(run, emit))
    monitor_task = asyncio.create_task(monitor())
    try:
        done, _ = await asyncio.wait(
            {task, monitor_task}, timeout=360, return_when=asyncio.FIRST_COMPLETED
        )
        if monitor_task in done:
            monitor_task.result()
            return
        if task in done:
            outcome = task.result()
        else:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            outcome = RunOutcome("failed", error_code="RUN_TIMEOUT")
    except LeaseLost:
        return
    except Exception as exc:
        logger.error("Agent run %s failed (%s)", run.id, type(exc).__name__)
        outcome = RunOutcome("failed", error_code="PIPELINE_ERROR")
    finally:
        task.cancel()
        monitor_task.cancel()
        await asyncio.gather(task, monitor_task, return_exceptions=True)
    await asyncio.to_thread(
        persist_progress, run, lease_id, events=events, outcome=outcome
    )


async def consume(stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            work = await asyncio.to_thread(claim_run)
            if work is not None:
                await run_claimed(*work)
                continue
        except Exception as exc:
            logger.error("Agent queue operation failed (%s)", type(exc).__name__)
            await asyncio.sleep(3)
        await asyncio.sleep(0.75)


async def serve(concurrency: int) -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    if hasattr(loop, "add_signal_handler"):
        try:
            loop.add_signal_handler(signal.SIGTERM, stop.set)
        except NotImplementedError:
            pass
    logger.info("AgentScope worker started with concurrency %s", concurrency)
    workers = [asyncio.create_task(consume(stop)) for _ in range(concurrency)]
    try:
        await stop.wait()
    finally:
        for worker in workers:
            worker.cancel()
        await asyncio.gather(*workers, return_exceptions=True)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the Synapse AgentScope execution worker"
    )
    parser.add_argument("--concurrency", type=int, choices=range(1, 9), default=2)
    args = parser.parse_args()
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
    )
    if "agentscope" not in {module.code for module in get_runtime_manifest().modules}:
        raise SystemExit("AgentScope is not enabled in this edition")
    asyncio.run(serve(args.concurrency))


if __name__ == "__main__":
    main()
