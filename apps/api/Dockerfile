# All Docker builds run on EC2. Digest verified against the registry on 2026-11-01.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
FROM ${NODE_IMAGE} AS base
WORKDIR /app
ENV CI=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl ffmpeg && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

FROM base AS dependencies
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches ./patches
COPY apps/api/package.json ./apps/api/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
RUN pnpm --filter @unsaid/api... install --frozen-lockfile

FROM dependencies AS build
COPY packages/contracts ./packages/contracts
COPY apps/api ./apps/api
RUN pnpm --filter @unsaid/contracts build \
 && pnpm --filter @unsaid/api lint \
 && pnpm --filter @unsaid/api typecheck \
 && pnpm --filter @unsaid/api test \
 && pnpm --filter @unsaid/api build \
 && cp -a apps/api/dist /app/runtime-dist \
 && rm -rf /app/runtime-dist/operations

# Only run in a separate, disposable Compose project on EC2, with test DB/Redis.
FROM build AS test
CMD ["pnpm", "--filter", "@unsaid/api", "test:integration"]

FROM base AS production-dependencies
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches ./patches
COPY apps/api/package.json ./apps/api/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
# pnpm 10 legacy deploy explicitly unfreezes and re-resolves the lockfile.
# Keep the workspace paths and install only its locked production dependencies.
RUN pnpm --filter @unsaid/api... install --prod --frozen-lockfile

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=production-dependencies --chown=node:node /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=build --chown=node:node /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build --chown=node:node /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /app/runtime-dist ./apps/api/dist
USER node
EXPOSE 3000 3001
CMD ["node", "apps/api/dist/main.js"]
