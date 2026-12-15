FROM mcr.microsoft.com/playwright:v1.56.1-noble
WORKDIR /app
RUN npm install --ignore-scripts --no-audit --no-fund playwright-core@1.56.1
COPY render.mjs .
USER pwuser
ENTRYPOINT ["node","render.mjs"]
