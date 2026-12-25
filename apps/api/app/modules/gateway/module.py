from app.modules.contracts import (
    EventContract,
    MigrationSpec,
    ModuleDefinition,
)
from app.modules.gateway.infrastructure.models import GATEWAY_OWNED_TABLES
from app.modules.gateway.interfaces.control_plane_routes import router

definition = ModuleDefinition(
    code="gateway",
    version="1.0.0",
    dependencies=("platform",),
    routers=(router,),
    api_prefix="/api/v1/gateway",
    permission_prefix="gateway",
    migration=MigrationSpec(
        namespace="gateway",
        schema="gateway",
        owned_tables=GATEWAY_OWNED_TABLES,
    ),
    event_publishers=(EventContract("gateway.alert.triggered", 1),),
    menus=(
        "gateway:provider:list",
        "gateway:provider:manage",
        "gateway:group:list",
        "gateway:group:manage",
        "gateway:key:list",
        "gateway:key:manage",
        "gateway:usage:list",
        "gateway:masking:list",
        "gateway:masking:manage",
        "gateway:alert:list",
        "gateway:alert:manage",
        "gateway:playground:use",
    ),
)
