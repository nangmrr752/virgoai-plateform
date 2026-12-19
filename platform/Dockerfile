FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY public public
COPY src src
COPY index.html ./
RUN npm run build && npm prune --omit=dev

FROM node:26.14.0-alpine3.23
LABEL org.opencontainers.image.title="Virgo AI Platform" \
      org.opencontainers.image.description="Self-hosted AI workspace platform"
WORKDIR /app
ENV NODE_ENV=production PORT=3080
COPY --from=build --chown=node:node /app/dist dist
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --chown=node:node alertmanager.mjs incident-notify.mjs oncall.mjs log-search.mjs monitoring.mjs gitlab-ci.mjs operations.mjs governance.mjs access.mjs api.mjs automations.mjs metrics.mjs workflow.mjs agents.mjs runbooks.mjs execution.mjs incident-response.mjs security.mjs features.mjs capabilities.mjs integrations.mjs mcp.mjs settings.mjs notify.mjs mfa.mjs duo.mjs workspace.mjs schema.sql migrate.mjs ./
COPY --chown=node:node migrations ./migrations
USER node
EXPOSE 3080
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3080/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node","api.mjs"]
