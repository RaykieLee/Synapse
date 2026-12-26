FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN groupadd -g 10001 agent && useradd -u 10001 -g 10001 -M agent \
    && mkdir -p /data/workspaces /data/blobs && chown -R 10001:10001 /data
COPY main.py migrate.py config.py channel_worker.py ./
COPY security ./security
COPY plugins ./plugins
COPY extensions ./extensions
RUN chmod -R a+rX /srv
USER 10001:10001
EXPOSE 8080
CMD ["uvicorn", "main:create", "--factory", "--host", "0.0.0.0", "--port", "8080"]
