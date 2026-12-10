ARG NODE_IMAGE=node:22-bookworm-slim
ARG PYTHON_IMAGE=python:3.12-slim-bookworm
ARG NPM_DEPS=online
ARG WEB_SOURCE=build
ARG PYTHON_DEPS=online

FROM ${NODE_IMAGE} AS npm-base
WORKDIR /src
COPY poc/web/package*.json ./

FROM ${NODE_IMAGE} AS studio-base
WORKDIR /studio
COPY opencode/package*.json ./

FROM studio-base AS studio-online
RUN npm ci --omit=dev --no-audit --no-fund

FROM studio-base AS studio-offline
COPY offline/npm-cache/ /npm-cache/
RUN npm ci --omit=dev --offline --cache /npm-cache --no-audit --no-fund

FROM studio-${NPM_DEPS} AS studio-dependencies

FROM npm-base AS npm-online
RUN npm ci --no-audit --no-fund

FROM npm-base AS npm-offline
COPY offline/npm-cache/ /npm-cache/
RUN npm ci --offline --cache /npm-cache --no-audit --no-fund

FROM npm-${NPM_DEPS} AS web-build
COPY poc/web/ ./
RUN npm run build

FROM ${PYTHON_IMAGE} AS web-prebuilt
WORKDIR /src
COPY offline/web-dist.tar.gz /tmp/
RUN tar xzf /tmp/web-dist.tar.gz && test -s dist/index.html

FROM web-${WEB_SOURCE} AS frontend

FROM ${PYTHON_IMAGE} AS python-base
COPY poc/collector/requirements.txt /tmp/requirements.txt

FROM python-base AS python-online
RUN pip install --no-cache-dir --prefix=/install -r /tmp/requirements.txt

FROM python-base AS python-wheels
COPY offline/wheels/ /wheels/
RUN pip install --no-cache-dir --no-index --find-links=/wheels --prefix=/install -r /tmp/requirements.txt

FROM python-${PYTHON_DEPS} AS dependencies

FROM ${PYTHON_IMAGE}
WORKDIR /app/poc
COPY --from=dependencies /install/ /usr/local/
COPY --from=frontend /src/dist/ web/dist/
COPY --from=studio-dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=studio-dependencies /studio/node_modules/ /app/opencode/node_modules/
COPY poc/collector/*.py poc/collector/admin-login.html collector/
COPY opencode/activity-map.example.json opencode/team.example.json opencode/team.schema.json opencode/build-team-config.mjs opencode/studio-agents.mjs /app/opencode/
COPY opencode/agents/ /app/opencode/agents/
RUN install -d -o 65532 -g 65532 /app/.agent-office
ENV PORT=8790 PYTHONDONTWRITEBYTECODE=1
USER 65532:65532
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ['PORT'] + '/healthz', timeout=3).close()"
CMD ["sh", "-c", "exec python -m uvicorn collector.app:app --host 0.0.0.0 --port \"$PORT\""]
