FROM node:25-alpine
RUN apk add --no-cache git docker-cli docker-cli-buildx
WORKDIR /app
COPY package.json server.js docker.js docker-policy.js ./
ENV NODE_ENV=production PORT=8788
EXPOSE 8788
CMD ["node", "server.js"]
