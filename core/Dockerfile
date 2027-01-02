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

ARG FARM_HUB_SIGNING_SECRET=""
COPY packages/session-contract ./packages/session-contract
RUN pnpm -C packages/session-contract build
COPY tools/record-build.cjs ./tools/
COPY core ./core
RUN pnpm -C core build:ts \
    && if [ -n "$FARM_HUB_SIGNING_SECRET" ]; then \
         node -e "const fs=require('fs'); const p='core/dist/config/hub-release-secret.js'; if(fs.existsSync(p)){ const s=fs.readFileSync(p,'utf8').replace(\"INJECTED_HUB_SIGNING_SECRET = ''\", 'INJECTED_HUB_SIGNING_SECRET = ' + JSON.stringify(process.env.FARM_HUB_SIGNING_SECRET)); fs.writeFileSync(p,s,'utf8'); }"; \
       fi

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

# Normalize static asset timestamps & permissions so CI checkout wall-clock mtimes never bust
# the ~70 MB static config/image layers across routine code-only releases.
FROM ${NODE_IMAGE} AS static-assets

WORKDIR /assets

COPY core/src/gameConfig ./gameConfig
COPY web/public/activity-assets ./activity-assets
COPY web/public/restaurant ./restaurant
COPY core/src/utils/tsdk.wasm core/src/utils/tsdk-wx.wasm ./utils/

RUN chmod -R a+rX,go-w /assets \
    && find /assets -exec touch -h -t 202001010000.00 {} +

# ==========================================

FROM ${NODE_IMAGE} AS runner

WORKDIR /app/core

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8
ENV NO_COLOR=1

RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata && \
    mkdir -p src/utils data/logs ../web/dist && \
    chmod -R 755 data && \
    touch -h -t 202001010000.00 /etc/localtime /etc/timezone src src/utils data data/logs ../web ../web/dist

# Stable runtime dependency layer (~20-25 MB, no web/dev packages)
COPY --from=prod-deps /app/node_modules ../node_modules/
COPY --from=prod-deps /app/core/node_modules ./node_modules/

# Stable static asset layers placed below frequently changing compiled code so normal updates only pull ~3-5 MB
COPY --from=static-assets /assets/gameConfig ./src/gameConfig
COPY --from=static-assets /assets/activity-assets ../web/dist/activity-assets
COPY --from=static-assets /assets/restaurant ../web/dist/restaurant
COPY --from=static-assets /assets/utils/tsdk.wasm /assets/utils/tsdk-wx.wasm ./src/utils/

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
    CMD wget -q --spider "http://127.0.0.1:${ADMIN_PORT:-3007}/api/game-version" || exit 1

CMD ["node", "client.js"]
