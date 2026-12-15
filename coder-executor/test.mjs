import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.CODER_ALLOWED_REPOS = "github:nangmrr752/virgoai-plateform,gitlab:engineering/service";
process.env.CODER_ALLOWED_BRANCH_PREFIXES = "virgo/,review/";
const { assertAllowedTarget, validBranch, applyChanges } = await import("./server.js");

test("executor only accepts explicitly allowlisted repositories and branches", () => {
  assertAllowedTarget({
    source: "github",
    repo: "nangmrr752/virgoai-plateform",
    branch: "virgo/security",
  });
  assertAllowedTarget({
    source: "gitlab",
    repo: "engineering/service",
    branch: "review/phase-one",
  });
  assert.throws(
    () => assertAllowedTarget({
      source: "github",
      repo: "nangmrr752/other-project",
      branch: "virgo/security",
    }),
    /allowlist/,
  );
  assert.throws(
    () => assertAllowedTarget({
      source: "github",
      repo: "nangmrr752/virgoai-plateform",
      branch: "main",
    }),
    /Branch is outside/,
  );
  assert.equal(validBranch("../main"), false);
  assert.equal(validBranch("virgo/security"), true);
});

test("proposed changes stay inside a temporary workspace and reject symlinks", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "virgo-executor-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await applyChanges(root, [{ path: "src/app.js", content: "export default 1;\n" }]);
  assert.equal(
    await fs.readFile(path.join(root, "src/app.js"), "utf8"),
    "export default 1;\n",
  );
  await fs.symlink(os.tmpdir(), path.join(root, "linked"));
  await assert.rejects(
    applyChanges(root, [{ path: "linked/outside.txt", content: "not allowed" }]),
    /symlinks/,
  );
  await assert.rejects(
    applyChanges(root, [{ path: "../outside.txt", content: "not allowed" }]),
    /Invalid file path/,
  );
});
