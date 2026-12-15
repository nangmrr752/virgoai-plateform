# Contributing

Open a pull request from a topic branch. Describe the change, the steps you tested and any database or configuration changes. Use synthetic data for examples and screenshots.

From `platform/`, use Node.js 24 and run `npm ci`, `npm run build` and `npm test`. Set TEST_DATABASE_URL to a disposable PostgreSQL instance to include integration tests. See the [testing notes](platform/README.md#tests) for browser checks. Check phone and desktop layouts when changing the UI.

Keep credentials, private URLs, logs and customer data out of commits.
