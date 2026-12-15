# Virgo Coder isolated test executor

This optional service runs separately from the platform API. Repository validation supports Node.js projects with a package.json test script.

## Security model

- Run this service behind HTTPS and a network firewall. Set a long random `CODER_EXECUTOR_TOKEN`; use the same value as the platform environment variable.
- Store Git provider tokens only in the executor environment: `CODER_GITHUB_TOKEN` and optionally `CODER_GITLAB_TOKEN`. Never send them from the Worker.
- Docker must be available to the executor host. Repository code runs in ephemeral containers with memory, CPU, and process limits. Dependency installation can access the network but receives no provider credentials; npm lifecycle scripts are disabled during install. The test container has no network and no Docker socket.
- Do not expose the Docker socket or this API publicly without TLS, token authentication, firewalling, and monitoring.
- This is an initial Node/npm runner, not a general-purpose CI system. Repositories without a test script are reported as unvalidated, not successful.

## Run

Build and run the image on a host with Docker available:

```sh
docker build -t virgo-coder-executor ./coder-executor
docker run --rm -p 127.0.0.1:8788:8788 \
  -e CODER_EXECUTOR_TOKEN='replace-with-a-long-random-secret' \
  -e CODER_GITHUB_TOKEN='github-token-with-read-only-repository-access' \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /tmp:/tmp \
  virgo-coder-executor
```

For GitLab, also set `CODER_GITLAB_TOKEN` and optionally `CODER_GITLAB_URL`. The host must have Docker installed and the container must be allowed to access the host Docker socket. This is a privileged capability: dedicate the host to this service and do not co-host unrelated workloads.

Configure CODER_EXECUTOR_URL and CODER_EXECUTOR_TOKEN in the platform environment. Use the private HTTPS base URL of the executor reverse proxy and the same secret on both services. See [Coder configuration](../platform/README.md#coder-project).

## Optional Docker builds

Set CODER_DOCKER_ENABLED=1 on a dedicated executor with Docker Buildx supporting resource limits. The platform requests build-only validation with a temporary local image tag. Never expose the executor or the Docker socket to the public internet.

### Optional HTML screenshot service

Build the fixed renderer from the repository root on the executor machine.

```sh
docker build -t virgo-preview:local coder-executor/preview
```

Set CODER_PREVIEW_ENABLED=1 and restart the executor. Authenticated POST /v1/preview accepts an html string up to 100,000 characters. Playwright renders static HTML at 390 × 844 and 1366 × 850. The ephemeral container runs as a non-root user, without networking, host mounts or page JavaScript. It returns JPEG images as base64. Use a separate trusted worker machine and enforce access controls at the executor boundary.
