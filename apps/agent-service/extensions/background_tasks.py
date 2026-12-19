"""Signed task controls which are not exposed by AgentScope 2.0.13's native router."""

from agentscope.app._router._schema._background_task import BackgroundTaskInfo, to_info
from agentscope.app.deps import (
    get_background_task_manager,
    get_current_user_id,
    get_message_bus,
    get_storage,
)
from agentscope.app.message_bus import MessageBusKeys
from fastapi import APIRouter, Depends, HTTPException

router = APIRouter(prefix="/background-tasks", tags=["background-tasks"])


class TaskDetail(BackgroundTaskInfo):
    output: str | None = None


@router.get("/{task_id}/detail", response_model=TaskDetail)
async def get_task_detail(
    task_id: str,
    user_id: str = Depends(get_current_user_id),
    manager=Depends(get_background_task_manager),
    storage=Depends(get_storage),
) -> TaskDetail:
    task = await manager.get_task(task_id, user_id=user_id)
    if task is None:
        raise HTTPException(404, "Background task not found")
    session = await storage.get_session(user_id, task.agent_id, task.session_id)
    output = None
    if session is not None and task.status != "running":
        # Native ToolOffloadMiddleware delivers results as hints in this session.
        # The task registry retains status and errors but does not store output.
        marker = f"(id={task.id}) has "
        for message in reversed(session.state.context):
            for block in message.get_content_blocks("hint"):
                hint = block.hint
                content = (
                    hint
                    if isinstance(hint, str)
                    else "\n".join(item.text for item in hint if item.type == "text")
                )
                if (
                    content.startswith("<system-notification>Tool '")
                    and marker in content
                ):
                    _, separator, result = content.partition("\n\nResult:\n\n")
                    if separator:
                        output = result.removesuffix("</system-notification>")[:32768]
                    break
            if output is not None:
                break
    return TaskDetail(**to_info(task).model_dump(), output=output)


@router.post("/{task_id}/cancel", response_model=BackgroundTaskInfo, status_code=202)
async def cancel_task(
    task_id: str,
    user_id: str = Depends(get_current_user_id),
    manager=Depends(get_background_task_manager),
    bus=Depends(get_message_bus),
) -> BackgroundTaskInfo:
    task = await manager.get_task(task_id, user_id=user_id)
    if task is None:
        raise HTTPException(404, "Background task not found")
    if task.status != "running":
        raise HTTPException(409, "Background task is no longer running")
    await bus.publish(MessageBusKeys.task_cancel_channel(), {"task_id": task.id})
    return to_info(task)
