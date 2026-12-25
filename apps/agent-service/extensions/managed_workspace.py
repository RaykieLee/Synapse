"""Native session sandboxes with Synapse as the MCP source of truth."""

import asyncio
import hashlib
import os
from pathlib import Path

from agentscope.app.workspace_manager import IsolationPolicy, K8sWorkspaceManager
from agentscope.app.workspace_manager._base import WorkspaceManagerBase
from agentscope.workspace import K8sWorkspace, LocalWorkspace


class EphemeralMcpSpecs:
    """Do not put decrypted configuration in a file the agent can read."""

    async def _save_mcp_file(self):
        pass

    async def _restore_mcp_specs(self):
        return {}


class SynapseLocalWorkspace(EphemeralMcpSpecs, LocalWorkspace):
    pass


class SynapseK8sWorkspace(EphemeralMcpSpecs, K8sWorkspace):
    pass


class SynapseLocalWorkspaceManager(WorkspaceManagerBase):
    """The native local manager in 2.0.13 uses an agent-wide workdir."""

    def __init__(self, root: str):
        super().__init__(isolation=IsolationPolicy.PER_SESSION)
        self.root = Path(root).resolve()
        self.workspaces = {}
        self.lock = asyncio.Lock()

    async def get_workspace(self, user_id, agent_id, session_id, workspace_id=None):
        delimiter = "\x00"
        key = hashlib.sha256(
            delimiter.join((user_id, agent_id, session_id, workspace_id or "")).encode()
        ).hexdigest()
        async with self.lock:
            if key not in self.workspaces:
                path = self.root / key
                if path.resolve() != path:
                    raise RuntimeError("Invalid local workspace root")
                workspace = SynapseLocalWorkspace(
                    workdir=os.fspath(path), workspace_id=workspace_id or key
                )
                await workspace.initialize()
                self.workspaces[key] = workspace
            return self.workspaces[key]

    async def close(self, workspace_id):
        async with self.lock:
            for key, workspace in list(self.workspaces.items()):
                if workspace.workspace_id == workspace_id:
                    del self.workspaces[key]
                    await workspace.close()

    async def close_all(self):
        async with self.lock:
            workspaces = list(self.workspaces.values())
            self.workspaces.clear()
        await asyncio.gather(*(ws.close() for ws in workspaces))


class SynapseK8sWorkspaceManager(K8sWorkspaceManager):
    """Keep the native pod/PVC lifecycle with memory-only MCP declarations."""

    async def _build_and_start(self, *, workspace_id):
        workspace = SynapseK8sWorkspace(
            workspace_id=workspace_id,
            kubeconfig=self._kubeconfig,
            namespace=self._namespace,
            image=self._image,
            image_pull_policy=self._image_pull_policy,
            image_pull_secrets=self._image_pull_secrets,
            resources=self._resources,
            node_selector=self._node_selector,
            tolerations=self._tolerations,
            service_account=self._service_account,
            gateway_port=self._gateway_port,
            storage_class=self._storage_class,
            storage_size=self._storage_size,
            delete_pvc_on_close=self._delete_pvc_on_close,
            env=self._env,
            default_mcps=self._default_mcps,
            skill_paths=self._skill_paths,
            extra_pip=self._extra_pip,
        )
        try:
            await workspace.initialize()
        except BaseException:
            await self._dispose_uninitialized(workspace)
            raise
        return workspace
