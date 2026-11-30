# Local-development image for artifacts/api-server.
# Debian (glibc), because pnpm-workspace.yaml strips the musl binaries.
FROM node:24-bookworm-slim
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.json ./
COPY patches ./patches
COPY lib ./lib
COPY artifacts/api-server ./artifacts/api-server
# Every other workspace package is left out of the image, so only the API
# server's slice of the lockfile is installed.
RUN pnpm install --frozen-lockfile --filter "@workspace/api-server..."
RUN pnpm --filter @workspace/api-server run build
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
