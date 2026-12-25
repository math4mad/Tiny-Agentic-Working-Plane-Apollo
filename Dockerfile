# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    WORKING_PLANE_ROOT=/data/workspace \
    HOME=/home/app
RUN addgroup -S app && adduser -S -h /home/app -G app app \
    && mkdir -p /data/workspace /home/app/.agentworking-plane \
    && chown -R app:app /data /home/app
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/package.json ./package.json
# Step D：Agent Memory / Observability 使用 @libsql/client（含原生 sqlite 绑定），运行时需要 node_modules。
COPY --from=build /app/node_modules ./node_modules
USER app
EXPOSE 4000
VOLUME ["/data", "/home/app/.agentworking-plane"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "dist-server/index.mjs"]
