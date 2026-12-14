FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS base

RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

# Copy root workspace files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Copy package manifests for all workspaces (for dependency resolution)
COPY packages/astro-polyglot/package.json packages/astro-polyglot/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY packages/astro-polyglot/ packages/astro-polyglot/

# Build
RUN pnpm --filter astro-polyglot build

# Run handler tests in containerized environment
CMD ["pnpm", "--filter", "astro-polyglot", "test"]
