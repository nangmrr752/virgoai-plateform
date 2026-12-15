# Contributing

Thank you for helping improve Virgo AI. By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- For bugs, open a [bug report](https://github.com/nangmrr752/virgoai-plateform/issues/new?template=bug_report.yml).
- For new features or large changes, open a [feature request](https://github.com/nangmrr752/virgoai-plateform/issues/new?template=feature_request.yml) first so the approach can be agreed. See the [roadmap](ROADMAP.md) for outstanding work.
- Report security problems privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## Making a change

Open a pull request from a topic branch. Describe the change, the steps you tested and any database or configuration changes. Use synthetic data for examples and screenshots. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for user-visible changes.

From `platform/`, use Node.js 24 and run `npm ci`, `npm run build` and `npm test`. Set TEST_DATABASE_URL to a disposable PostgreSQL instance to include integration tests. See the [testing notes](platform/README.md#tests) for browser checks. Check phone and desktop layouts when changing the UI.

Keep credentials, private URLs, logs and customer data out of commits.

## Licensing of contributions

Virgo AI is licensed under the [GNU AGPL v3 or later](LICENSE). Contributions are accepted under the same license.

Sign off each commit to certify the [Developer Certificate of Origin](https://developercertificate.org/), which states that you wrote the change or otherwise have the right to submit it under the project license:

```sh
git commit -s
```
