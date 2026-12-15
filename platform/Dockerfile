FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY public public
COPY src src
COPY index.html .
RUN npm run build && npm prune --omit=dev
FROM node:24.22.1-alpine3.23
WORKDIR /app
COPY --from=build /app/dist dist
COPY --from=build /app/node_modules node_modules
COPY api.mjs features.mjs capabilities.mjs integrations.mjs schema.sql migrate.mjs ./
COPY migrations ./migrations
USER node
CMD ["node","api.mjs"]
