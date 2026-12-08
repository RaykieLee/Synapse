ARG PYTHON_BASE_IMAGE=python:3.14-slim
FROM ${PYTHON_BASE_IMAGE}

ENV PYTHONUNBUFFERED=1
ENV UV_COMPILE_BYTECODE=1
ENV UV_LINK_MODE=copy
ENV PATH="/app/apps/api/.venv/bin:$PATH"
ENV PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ENV UV_INDEX_URL=https://pypi.org/simple

RUN pip install --no-cache-dir uv==0.9.26

WORKDIR /app/apps/api

ARG BUILD_MANIFEST=artifacts/items/build-manifest.json

COPY ./apps/api/pyproject.toml ./apps/api/uv.lock ./apps/api/alembic.ini ./

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

ARG AGENTSCOPE_RUNTIME=0
COPY ./apps/api/agentscope-revision.txt ./apps/api/agentscope.requirements.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=artifacts,target=/build-artifacts,readonly \
    if [ "$AGENTSCOPE_RUNTIME" = "1" ]; then \
      revision="$(cat agentscope-revision.txt)" && \
      uv pip install --no-deps -r agentscope.requirements.lock "/build-artifacts/agent-runtime/${revision}/"agentscope-*.whl && \
      uv pip check; \
    fi

COPY ./apps/api/scripts ./scripts
COPY ./apps/api/app ./app
COPY ./editions /app/editions
COPY ${BUILD_MANIFEST} /app/build/build-manifest.json

ENV BUILD_MANIFEST_PATH=/app/build/build-manifest.json

CMD ["fastapi", "run", "app/main.py", "--host", "0.0.0.0", "--port", "8000", "--workers", "4"]
