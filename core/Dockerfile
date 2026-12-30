# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:22.24.0-alpine
ARG PNPM_VERSION=10.30.2
ARG NPM_REGISTRY=https://registry.npmjs.org/

FROM ${NODE_IMAGE} AS pnpm-base

ARG PNPM_VERSION
ARG NPM_REGISTRY

WORKDIR /app

RUN npm config set registry "${NPM_REGISTRY}" \
    && npm install --global "pnpm@${PNPM_VERSION}" \
    && pnpm config set registry "${NPM_REGISTRY}" \
    && pnpm config set store-dir /pnpm/store \
    && pnpm --version

# Dependency installation is isolated from source copies so normal code changes
# keep this expensive layer cached. The store cache also survives lockfile edits.
FROM pnpm-base AS workspace-deps

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/
COPY packages/session-contract/package.json packages/session-contract/runtime.cjs ./packages/session-contract/

RUN --mount=type=cache,id=farm-helper-pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile

# Web and Core use independent stages. BuildKit can reuse or execute them
# independently instead of rebuilding Web after a Core-only source change.
FROM workspace-deps AS web-builder

COPY web ./web
RUN pnpm -C web build \
    && cp -a /app/web/dist /app/web/dist-slim \
    && rm -rf /app/web/dist-slim/activity-assets /app/web/dist-slim/restaurant /app/web/dist-slim/icon.icns

FROM workspace-deps AS core-builder

COPY packages/session-contract ./packages/session-contract
RUN pnpm -C packages/session-contract build
COPY tools/record-build.cjs ./tools/
COPY core ./core
RUN pnpm -C core build:ts

# Only install farm-helper-core runtime dependencies (excluding web/dev packages like naive-ui, vue, typescript, esbuild)
# and normalize mtimes so version-only bumps reuse the exact same node_modules layer digest.
FROM pnpm-base AS prod-deps

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/
COPY packages/session-contract/package.json packages/session-contract/runtime.cjs ./packages/session-contract/

RUN --mount=type=cache,id=farm-helper-pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm --filter=farm-helper-core... install --prod --frozen-lockfile \
    && rm -f /app/node_modules/.modules.yaml /app/node_modules/.pnpm/lock.yaml \
    && find /app/node_modules /app/core/node_modules -exec touch -h -t 202001010000.00 {} +

# ==========================================

FROM ${NODE_IMAGE} AS runner

WORKDIR /app/core

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai

RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata && \
    mkdir -p src/utils data/logs ../web/dist && \
    chmod -R 755 data

# Stable runtime dependency layer (~20-25 MB, no web/dev packages)
COPY --from=prod-deps /app/node_modules ../node_modules/
COPY --from=prod-deps /app/core/node_modules ./node_modules/

# Stable static asset layers placed below frequently changing compiled code so normal updates only pull ~2-4 MB
COPY core/src/gameConfig ./src/gameConfig
COPY web/public/activity-assets ../web/dist/activity-assets
COPY web/public/restaurant ../web/dist/restaurant
COPY core/src/utils/tsdk.wasm core/src/utils/tsdk-wx.wasm ./src/utils/

# Frequently changing application code & compiled frontend bundles (top layers)
COPY --from=core-builder /app/package.json ../package.json
COPY --from=core-builder /app/core/package.json ./package.json
COPY --from=core-builder /app/packages/session-contract/package.json ../packages/session-contract/package.json
COPY --from=core-builder /app/packages/session-contract/runtime.cjs ../packages/session-contract/runtime.cjs
COPY --from=core-builder /app/packages/session-contract/dist ../packages/session-contract/dist
COPY --from=core-builder /app/core/src/activity-data ./src/activity-data
COPY --from=core-builder /app/core/src/proto ./src/proto
COPY --from=core-builder /app/core/client.js ./client.js
COPY --from=core-builder /app/core/dist ./dist
COPY --from=web-builder /app/web/dist-slim ../web/dist

VOLUME ["/app/core/data"]

EXPOSE 3007

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:3007/api/game-version || exit 1

CMD ["node", "client.js"]
