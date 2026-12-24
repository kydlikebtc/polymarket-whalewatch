# syntax=docker/dockerfile:1
#
# WhaleWatch in one image: a single Node process serves the pages and the API
# and runs the engine's polling loops (started from instrumentation.ts).
# docker-compose.yml builds and runs it; the SQLite database sits on the
# volume mounted at /app/data.

# Both stages use the same base, so the native addon built in the first one
# loads in the second. CI and CONTRIBUTING.md name the same Node version.
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- build: dependencies and `next build` -----------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# better-sqlite3 is a native addon. npm ci downloads a prebuilt Linux binary
# when one matches and otherwise compiles it, which needs these three tools.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# The manifest and lockfile go in on their own first: a source change then
# reuses the cached dependency layer. Dependencies are always installed here,
# never copied from the host, whose node_modules may be built for another OS.
COPY package.json package-lock.json ./
RUN npm ci

# .dockerignore keeps node_modules, .next, .git, .env files and databases
# out of this copy.
COPY . .
RUN npm run build

# ---- runtime ------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    DASH_DB=/app/data/data.sqlite

# The commit this image is built from, shown in the page footer and used for its
# "Source code" link. Optional; left empty, the footer shows the version only.
ARG GIT_COMMIT=
ENV GIT_COMMIT=${GIT_COMMIT}

# Read by registries; the source line links a published image to this repository.
ARG VERSION=
LABEL org.opencontainers.image.source="https://github.com/kydlikebtc/polymarket-whalewatch" \
      org.opencontainers.image.description="WhaleWatch: Polymarket whale and smart-money monitoring" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}"

# Only what the server reads at runtime. Everything is owned by the unprivileged
# `node` user as it is copied, so no separate chown layer duplicates it.
COPY --from=build --chown=node:node \
  /app/package.json /app/tsconfig.json /app/next.config.mjs /app/instrumentation.ts \
  ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/app ./app
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/worker ./worker
COPY --from=build --chown=node:node /app/scripts ./scripts
# /api-docs renders docs/api-access.md when it is requested.
COPY --from=build --chown=node:node /app/docs ./docs

# The volume mounts over /app/data; creating it here gives a fresh volume the
# right owner. DASH_DB above points the site and the engine at the same file.
RUN mkdir -p /app/data && chown node:node /app /app/data

USER node
EXPOSE 3000

# scripts/dev-server.mjs start: loads .env when one is present, then runs
# `next start` with PORT and DASH_DB from the environment.
CMD ["npm", "run", "start"]
