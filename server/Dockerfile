# Staging image. Base pinned by exact tag AND multi-arch index digest; bump both together
# (procedure and last scan: docs/security/server-release-audit.md).
# node 22.24.0 on Debian 13 trixie-slim, digest checked 2026-12-12.
# Literal FROM lines (no ARG) so Dependabot's docker updater can see and bump them;
# CI checks both stages use the same pinned reference.

FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
# npm ci installs exactly the reviewed lockfile and fails if it drifts from package.json.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389
# Debian security fixes newer than the pinned base. The runtime never uses npm, npx,
# corepack or yarn; their bundled dependencies carried most scanner findings, so drop them.
RUN apt-get update \
 && apt-get -y --no-install-recommends upgrade \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app/server
COPY --from=deps /app/server/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
# Runtime only; do not ship test fixtures, migration rehearsal or preview UI.
COPY server/studio/runtime.mjs server/studio/runtime-preflight.mjs server/studio/task-api.mjs server/studio/upload.mjs server/studio/review-payload.mjs server/studio/review-quality.mjs ./studio/
# Pure wire model shared with the operator UI (no static UI or preview fixtures).
COPY server/studio/ui/history-model.mjs ./studio/ui/
COPY contracts /app/contracts
ENV NODE_ENV=production
USER node
EXPOSE 8080 8081
CMD ["node","src/main.mjs"]
