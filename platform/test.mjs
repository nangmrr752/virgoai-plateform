import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { setTimeout as wait } from "node:timers/promises";
test(
  "local organization and streaming",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const db = new pg.Client({
      connectionString: process.env.TEST_DATABASE_URL,
    });
    await db.connect();
    const schema = "test_" + randomUUID().replaceAll("-", "");
    await db.query("create schema " + schema);
    await db.query("set search_path=" + schema);
    t.after(async () => {
      await db.query("drop schema " + schema + " cascade");
      await db.end();
    });
    const calls = [],
      voices = [];
    let delegatedAgentId = null;
    let securityEventId = null;
    const model = createServer(async (req, res) => {
      if (req.url === "/api/tags" || req.url === "/api/ps")
        return res.end('{"models":[{"name":"local","size_vram":242}]}');
      if (req.url === "/api/generate") return res.end("{}");
      if (req.url === "/metrics")
        return res.end('DCGM_FI_DEV_GPU_UTIL{gpu="0"} 34');
      if (req.method === "GET") return res.end('{"data":[{"id":"local"}]}');
      let body = "";
      for await (const c of req) body += c;
      if (req.url.endsWith("/transcriptions"))
        return res.end('{"text":"test voice"}');
      if (req.url.endsWith("/speech")) {
        voices.push(JSON.parse(body).voice);
        return res.end("audio");
      }
      const request = JSON.parse(body);
      if (req.url.endsWith("/embeddings"))
        return res.end(
          JSON.stringify({
            data: request.input.map((x, index) => ({
              index,
              embedding: [1, 0],
            })),
          }),
        );
      if (request.stream === false) {
        const last = request.messages.at(-1);
        if (request.messages[0]?.content?.includes("defensive DevOps incident analyst"))
          return res.end(JSON.stringify({
            choices: [{
              message: {
                role: "assistant",
                content: JSON.stringify({
                  summary: "Pod startup failures detected in Kubernetes.",
                  root_cause: "The recent events indicate a container startup failure.",
                  recommendation: "Review the deployment image and recent configuration changes; use the approved rollback process if confirmed.",
                  confidence: 0.86,
                  evidence_event_ids: [Number(securityEventId)],
                }),
              },
            }],
            usage: { prompt_tokens: 150, completion_tokens: 65 },
          }));
        const hasTool = (name) =>
          request.tools?.some((tool) => tool.function?.name === name);
        if (hasTool("virgo_memory_remember") && last?.content === "remember note")
          return res.end(JSON.stringify({
            choices: [{
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{
                  id: "memory-call-1",
                  type: "function",
                  function: {
                    name: "virgo_memory_remember",
                    arguments: JSON.stringify({
                      key: "answer-style",
                      value: "Prefers short practical answers",
                    }),
                  },
                }],
              },
            }],
            usage: { prompt_tokens: 15, completion_tokens: 4 },
          }));
        if (hasTool("virgo_agent_delegate") && last?.content === "delegate note")
          return res.end(JSON.stringify({
            choices: [{
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{
                  id: "delegate-call-1",
                  type: "function",
                  function: {
                    name: "virgo_agent_delegate",
                    arguments: JSON.stringify({
                      agent_id: delegatedAgentId,
                      task: "Complete the child subtask",
                    }),
                  },
                }],
              },
            }],
            usage: { prompt_tokens: 18, completion_tokens: 5 },
          }));
        if (request.messages.some((message) => message.role === "tool"))
          return res.end(JSON.stringify({
            choices: [{
              message: {
                role: "assistant",
                content: request.messages.at(-1).content.includes("delegated_to")
                  ? "Delegated task completed."
                  : "Personal memory saved.",
              },
            }],
            usage: { prompt_tokens: 20, completion_tokens: 6 },
          }));
        return res.end(JSON.stringify({
          choices: [{
            message: {
              role: "assistant",
              content: "Child agent completed the task.",
            },
          }],
          usage: { prompt_tokens: 12, completion_tokens: 8 },
        }));
      }
      calls.push(request);
      if (request.messages.at(-1).content === "busy") {
        res.writeHead(429);
        return res.end();
      }
      res.write('data: {"choices":[{"delta":{"content":"Hello Virgo"}}]}\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":17,"completion_tokens":3}}\n\n');
      res.end('data: [DONE]\n\n');
    });
    await new Promise((r) => model.listen(0, "127.0.0.1", r));
    t.after(() => model.close());
    const origin = "http://127.0.0.1:32859",
      key = randomUUID();
    const app = spawn(process.execPath, ["api.mjs"], {
      stdio: "inherit",
      env: {
        ...process.env,
        PORT: "32859",
        ORIGIN: origin,
        MODEL_URL: "http://127.0.0.1:" + model.address().port + "/v1",
        MODEL_KEY: "",
        MODEL_USAGE_STREAM: "true",
        TTS_VOICE_KM: "khmer",
        OLLAMA_URL: "http://127.0.0.1:" + model.address().port,
        GPU_METRICS_URL:
          "http://127.0.0.1:" + model.address().port + "/metrics",
        EMBEDDING_MODEL: process.env.TEST_VECTOR ? "test" : "",
        VOICE_URL: "http://127.0.0.1:" + model.address().port + "/v1",
        VOICE_KEY: "",
        STT_MODEL: "asr",
        TTS_MODEL: "tts",
        SETUP_KEY: key,
        PGOPTIONS: "-c search_path=" + schema,
        DATABASE_URL: process.env.TEST_DATABASE_URL,
      },
    });
    t.after(() => app.kill());
    const request = (path, body, cookie = "") =>
      fetch(origin + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: { origin, cookie, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    for (let i = 0; i < 50; i++) {
      try {
        await request("state");
        break;
      } catch {
        await wait(100);
      }
    }
    const securityHeaders = await request("state");
    assert.equal(securityHeaders.headers.get("x-frame-options"), "DENY");
    assert.equal(securityHeaders.headers.get("referrer-policy"), "no-referrer");
    assert.equal((await request("admin")).status, 401);
    const login = {
      setup: true,
      email: "owner@example.org",
      key,
      password: randomUUID(),
      name: "Example",
      model: "local",
    };
    const session = async (body) => {
      const r = await request("signin", body);
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie").split(";")[0];
    };
    const admin = await session(login);
    assert.equal((await request("signin", login)).status, 409);
    assert.deepEqual(
      await (await request("admin/models", null, admin)).json(),
      ["local"],
    );
    const member = {
      email: "user@example.org",
      password: randomUUID(),
      role: "member",
    };
    assert.equal((await request("admin/user", member, admin)).status, 200);
    const user = await session(member);
    const userState = await (await request("state", null, user)).json();
    assert.ok(userState.user.modules.includes("Agents"));
    const availableSkills = await (await request("agents/skills", null, user)).json();
    assert.ok(availableSkills.some((skill) => skill.name === "memory.remember"));
    assert.equal(
      (await request("agents", { name: "Not allowed" }, user)).status,
      403,
    );

    const memoryAgentResponse = await request("agents", {
      name: "Personal Notes",
      description: "Keeps private user preferences",
      instructions: "Save non-sensitive preferences when asked. Confirm what was saved.",
      model: "local",
      audience: "all",
      tools: ["memory.search", "memory.remember"],
      memory_enabled: true,
      allow_delegation: false,
      max_tool_rounds: 2,
    }, admin);
    assert.equal(memoryAgentResponse.status, 201);
    const memoryAgent = await memoryAgentResponse.json();
    assert.equal(memoryAgent.memory_enabled, true);
    const visibleAgents = await (await request("agents", null, user)).json();
    assert.ok(visibleAgents.some((agent) => agent.id === memoryAgent.id));
    const memoryRunResponse = await request(
      "agents/" + memoryAgent.id + "/run",
      { prompt: "remember note" },
      user,
    );
    assert.equal(memoryRunResponse.status, 200);
    const memoryRun = await memoryRunResponse.json();
    assert.equal(memoryRun.answer, "Personal memory saved.");
    assert.equal(memoryRun.tool_trace[0].tool, "memory.remember");
    assert.equal(memoryRun.estimated, false);
    const personalMemory = await (await request("agents/" + memoryAgent.id + "/memory", null, user)).json();
    assert.equal(personalMemory.length, 1);
    assert.equal(personalMemory[0].memory_key, "answer-style");
    assert.match(personalMemory[0].memory_value, /short practical answers/);
    const otherUsersMemory = await (await request("agents/" + memoryAgent.id + "/memory", null, admin)).json();
    assert.deepEqual(otherUsersMemory, []);
    const privateRuns = await (await request("agents/" + memoryAgent.id + "/runs", null, user)).json();
    assert.equal(privateRuns.length, 1);
    assert.equal(privateRuns[0].status, "succeeded");
    assert.deepEqual(await (await request("agents/" + memoryAgent.id + "/runs", null, admin)).json(), []);
    assert.equal((await request("agents/" + memoryAgent.id + "/memory/clear", {}, user)).status, 200);
    assert.deepEqual(await (await request("agents/" + memoryAgent.id + "/memory", null, user)).json(), []);

    const childAgentResponse = await request("agents", {
      name: "Child Researcher",
      description: "Completes a bounded delegated task",
      instructions: "Complete the supplied subtask and return concise findings.",
      model: "local",
      audience: "all",
      tools: [],
      memory_enabled: false,
      allow_delegation: false,
      max_tool_rounds: 1,
    }, admin);
    assert.equal(childAgentResponse.status, 201);
    const childAgent = await childAgentResponse.json();
    delegatedAgentId = childAgent.id;
    const parentAgentResponse = await request("agents", {
      name: "Orchestrator",
      description: "Delegates one bounded task to a specialist",
      instructions: "Delegate the supplied subtask to the configured child agent and summarize its result.",
      model: "local",
      audience: "all",
      tools: ["agents.delegate"],
      memory_enabled: false,
      allow_delegation: true,
      max_tool_rounds: 2,
    }, admin);
    assert.equal(parentAgentResponse.status, 201);
    const parentAgent = await parentAgentResponse.json();
    const delegationResponse = await request(
      "agents/" + parentAgent.id + "/run",
      { prompt: "delegate note" },
      user,
    );
    assert.equal(delegationResponse.status, 200);
    const delegation = await delegationResponse.json();
    assert.equal(delegation.answer, "Delegated task completed.");
    assert.equal(delegation.tool_trace[0].tool, "agents.delegate");
    const delegatedRuns = await (await request("agents/" + childAgent.id + "/runs", null, user)).json();
    assert.equal(delegatedRuns.length, 1);
    assert.equal(Number(delegatedRuns[0].parent_run), Number(delegation.id));
    assert.equal(delegatedRuns[0].status, "succeeded");

    const incidentInsert = await db.query(
      `insert into security_incidents(
        team,group_key,source,title,severity,status,summary,occurrence_count,first_seen,last_seen
      ) values(
        'General','test-crashloopbackoff','Kubernetes','Kubernetes: CrashLoopBackOff',
        'high','open','Container repeatedly fails during startup',1,now(),now()
      ) returning id`,
    );
    const incidentId = Number(incidentInsert.rows[0].id);
    const eventInsert = await db.query(
      `insert into security_events(
        team,incident_id,source,fingerprint,occurred_at,severity,category,summary,message,resource
      ) values(
        'General',$1,'Kubernetes','test-security-event-fingerprint',now(),
        'high','BackOff','Container failed to start',
        'Back-off restarting failed container','{"namespace":"payments","kind":"Pod","name":"api-0"}'::jsonb
      ) returning id`,
      [incidentId],
    );
    securityEventId = Number(eventInsert.rows[0].id);
    await db.query(
      "insert into security_incident_events(incident_id,event_id) values($1,$2)",
      [incidentId, securityEventId],
    );
    const securityDashboardResponse = await request("security/dashboard", null, admin);
    assert.equal(securityDashboardResponse.status, 200);
    const securityDashboard = await securityDashboardResponse.json();
    assert.ok(securityDashboard.severity.some((row) => row.severity === "high"));
    const visibleIncidents = await (await request("security/incidents", null, admin)).json();
    assert.ok(visibleIncidents.some((row) => Number(row.id) === incidentId));
    assert.equal((await request("security/dashboard", null, user)).status, 403);
    const incidentDetail = await (await request("security/incidents/" + incidentId, null, admin)).json();
    assert.equal(incidentDetail.events.length, 1);
    const triageResponse = await request("security/incidents/" + incidentId + "/triage", {}, admin);
    assert.equal(triageResponse.status, 201);
    const triage = await triageResponse.json();
    assert.equal(triage.status, "pending_approval");
    assert.equal(triage.estimated, false);
    assert.equal(triage.confidence, 0.86);
    assert.deepEqual(triage.evidence, [securityEventId]);
    assert.match(triage.recommendation, /approved rollback process/);
    const pendingDetail = await (await request("security/incidents/" + incidentId, null, admin)).json();
    assert.equal(pendingDetail.incident.status, "awaiting_approval");
    assert.equal(pendingDetail.triage[0].status, "pending_approval");
    assert.equal(
      (await request("security/triage/" + triage.id + "/decision", { decision: "approved" }, user)).status,
      403,
    );
    const approval = await request("security/triage/" + triage.id + "/decision", { decision: "approved" }, admin);
    assert.equal(approval.status, 200);
    const approvalResult = await approval.json();
    assert.equal(approvalResult.execution, "not_executed");
    const approvedDetail = await (await request("security/incidents/" + incidentId, null, admin)).json();
    assert.equal(approvedDetail.incident.status, "triaged");
    assert.equal(approvedDetail.triage[0].status, "approved");
    assert.equal(
      (await request("security/incidents/" + incidentId + "/status", { status: "resolved" }, admin)).status,
      200,
    );
    const noLongerActive = await (await request("security/dashboard", null, admin)).json();
    assert.equal(
      (noLongerActive.severity || []).some((row) => row.severity === "high"),
      false,
    );

    const invalidLogin = { email: "throttle@example.org", password: "not-a-valid-password" };
    for (let attempt = 0; attempt < 10; attempt++)
      assert.equal((await request("signin", invalidLogin)).status, 401);
    assert.equal((await request("signin", invalidLogin)).status, 429);
    // A throttled account must not prevent a different valid account from signing in.
    assert.equal((await request("signin", member)).status, 200);
    assert.equal(
      await (await request("voice/speech", { text: "hello" }, user)).text(),
      "audio",
    );
    await request("voice/speech", { text: "សួស្តី", language: "km" }, user);
    assert.equal(voices.at(-1), "khmer");
    const runtime = await (await request("admin/runtime", null, admin)).json();
    assert.equal(runtime.models[0].vram, 242);
    assert.equal(runtime.gpu[0].value, 34);
    assert.equal(
      (await request("admin/runtime", { model: "local", load: true }, user))
        .status,
      403,
    );
    assert.equal(
      (await request("admin/runtime", { model: "local", load: true }, admin))
        .status,
      200,
    );
    const transcript = await fetch(origin + "/api/voice/transcribe", {
      method: "POST",
      headers: { origin, cookie: user, "Content-Type": "audio/webm" },
      body: "recording",
    });
    assert.deepEqual(await transcript.json(), { text: "test voice" });
    assert.equal((await request("admin", null, user)).status, 403);
    assert.equal((await request("chat/Coder", {}, user)).status, 403);
    assert.equal(
      (await request("library", { kind: "Bots" }, user)).status,
      403,
    );
    for (const kind of ["Knowledge", "Studio", "Bots"])
      assert.equal(
        (
          await request(
            "library",
            { kind, title: "Demo", body: "first\n---\nsecond" },
            admin,
          )
        ).status,
        200,
      );
    const items = await (await request("library", null, user)).json();
    assert.deepEqual(
      items.map((x) => x.kind),
      ["Bots", "Knowledge"],
    );
    const thread = randomUUID();
    const talk = async (mod, cookie, resource) =>
      assert.match(
        await (
          await request(
            "chat/" + mod,
            { thread, resource, prompt: "help" },
            cookie,
          )
        ).text(),
        /Hello Virgo/,
      );
    await talk("Chat", user, items[1].id);
    assert.match(calls.at(-1).messages.at(-1).content, /Reference document/);
    assert.equal(calls.at(-1).max_tokens, 2048);
    assert.equal(calls.at(-1).stream_options.include_usage, true);
    const usageAfterChat = await (await request("admin/usage", null, admin)).json();
    assert.ok(Number(usageAfterChat.teams.find((team) => team.team === "General").used_tokens) > 0);
    assert.ok(usageAfterChat.byModel.some((entry) => entry.model === "local"));
    assert.equal((await request("admin/usage", null, user)).status, 403);
    assert.equal((await request("admin/audit", null, user)).status, 403);
    assert.equal(
      (await request("admin/budget", { team: "General", monthly_tokens: 1 }, admin)).status,
      200,
    );
    const blockedByBudget = await request(
      "chat/Chat",
      { thread: randomUUID(), prompt: "budget limit check" },
      user,
    );
    assert.equal(blockedByBudget.status, 429);
    assert.match((await blockedByBudget.json()).error, /token budget/);
    assert.equal(
      (await request("admin/budget", { team: "General", monthly_tokens: 0 }, admin)).status,
      200,
    );
    const audit = await (await request("admin/audit?limit=100", null, admin)).json();
    assert.ok(audit.some((entry) => entry.action === "completed" && entry.module === "Chat"));
    const auditCsv = await request("admin/audit.csv?days=30", null, admin);
    assert.equal(auditCsv.status, 200);
    assert.ok(auditCsv.headers.get("content-type").includes("text/csv"));
    assert.match(
      await auditCsv.text(),
      /"created_utc","email","team","module","action","duration_ms"/,
    );
    assert.deepEqual(
      await (await request("chat/Chat?thread=" + thread, null, admin)).json(),
      [],
    );
    await talk("Bots", user, items[0].id);
    await talk(
      "Studio",
      admin,
      (await (await request("library", null, admin)).json()).find(
        (x) => x.kind === "Studio",
      ).id,
    );
    assert.equal(calls.length, 4);
    assert.match(calls.at(-1).messages.at(-1).content, /Previous step/);
    assert.equal(
      (await request("chat/Chat", { thread, prompt: "busy" }, user)).status,
      429,
    );
    assert.equal(
      (await (await request("metrics", null, user)).json()).find(
        (m) => m.module === "Chat",
      ).failures,
      1,
    );
    const report = await (await request("activity?days=30", null, user)).json();
    assert.ok(report.some((x) => x.module === "Chat" && x.failures === 1));
    assert.equal(
      (await request("admin/probe", { model: "local" }, admin)).status,
      200,
    );
    assert.equal(
      (await request("admin/probe", { model: "local" }, user)).status,
      403,
    );
    assert.equal(
      (
        await request(
          "chat/Chat/organize",
          { thread, title: "My project", favorite: true },
          user,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await request(
          "chat/Chat/organize",
          { thread, title: "My project", favorite: true },
          admin,
        )
      ).status,
      403,
    );
    assert.equal(
      (await (await request("chat/Chat", null, user)).json())[0].favorite,
      true,
    );
    await request(
      "library",
      {
        kind: "Knowledge",
        audience: "analyst",
        title: "Internal",
        body: "first secret",
      },
      admin,
    );
    const secret = (await (await request("library", null, admin)).json())[0];
    assert.equal(secret.title, "Internal");
    assert.equal(
      (
        await request(
          "chat/Chat",
          { thread, resource: secret.id, prompt: "first" },
          user,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "chat/Chat",
          { thread, model: "other", prompt: "first" },
          user,
        )
      ).status,
      403,
    );
    await request("admin/models", { Chat: "local", choices: "other" }, admin);
    const answer = await (
      await request(
        "chat/Chat",
        { thread, model: "other", resource: "auto", prompt: "first" },
        user,
      )
    ).text();
    assert.match(answer, /Demo/);
    assert.doesNotMatch(answer, /Internal/);
    assert.equal(calls.at(-1).model, "other");
    assert.doesNotMatch(calls.at(-1).messages.at(-1).content, /secret/);
    assert.equal((await request("feed/Elasticsearch", null, user)).status, 403);
    if (process.env.TEST_VECTOR) {
      for (const id of [secret.id, items[1].id]) {
        assert.equal(
          (await request("library/index", { id }, user)).status,
          403,
        );
        assert.equal(
          (await request("library/index", { id }, admin)).status,
          200,
        );
      }
      const found = await (
        await request(
          "chat/Chat",
          { thread, resource: "semantic", prompt: "semantic query" },
          user,
        )
      ).text();
      assert.match(found, /Demo/);
      assert.doesNotMatch(found, /Internal/);
    }
    const body =
      "virgo-flow:1\n" +
      JSON.stringify([
        { prompt: "match", when: "HELP", otherwise: "miss" },
        { prompt: "wrong", when: "absent", otherwise: "correct" },
      ]);
    assert.equal(
      (
        await request(
          "library",
          { kind: "Studio", title: "conditional", body },
          admin,
        )
      ).status,
      200,
    );
    const flow = (await (await request("library", null, admin)).json())[0];
    await talk("Studio", admin, flow.id);
    assert.match(calls.at(-2).messages[0].content, /match$/);
    assert.match(calls.at(-1).messages[0].content, /correct$/);
    const { provision, groupRules } = await import("./capabilities.mjs");
    const one = async (sql, ...params) => (await db.query(sql, params)).rows[0];
    await db.query("set search_path=" + schema);
    const appliedMigrations = (await db.query(
      "select version,checksum from virgo_schema_migrations order by version",
    )).rows;
    assert.equal(appliedMigrations.length, 1);
    assert.equal(appliedMigrations[0].version, "0001_baseline");
    assert.match(appliedMigrations[0].checksum, /^[a-f0-9]{64}$/);
    const auditRecord = (await db.query("select id from audit_log order by id limit 1")).rows[0];
    assert.ok(auditRecord);
    await assert.rejects(
      db.query("update audit_log set action='tampered' where id=$1", [auditRecord.id]),
      /append-only/,
    );
    await assert.rejects(
      db.query("delete from audit_log where id=$1", [auditRecord.id]),
      /append-only/,
    );
    const claims = { iss: "https://example.org", sub: "one", groups: ["dev"] };
    const rules = groupRules('[{"group":"dev","role":"developer"}]');
    assert.throws(() => groupRules('[{"group":"dev","role":"admin"}]'));
    assert.ok(!(await provision(one, claims, login.email, rules, true)));
    const mail = "new@example.org";
    assert.ok(!(await provision(one, claims, mail, rules, false)));
    const provisioned = await provision(one, claims, mail, rules, true);
    assert.ok(provisioned.id);
    assert.ok(
      !(await provision(one, { ...claims, sub: "two" }, mail, rules, true)),
    );
    assert.ok(
      !(await provision(one, { ...claims, groups: [] }, mail, rules, true)),
    );
    await one("update people set role='disabled' where id=$1", provisioned.id);
    assert.ok(!(await provision(one, claims, mail, rules, true)));
    const other = {
      ...member,
      email: "department@example.org",
      team: "Engineering",
      role: "developer",
    };
    assert.equal(
      (await request("admin/team", { name: other.team }, user)).status,
      403,
    );
    assert.equal(
      (await request("admin/team", { name: other.team }, admin)).status,
      200,
    );
    assert.equal((await request("admin/user", other, admin)).status, 200);
    const foreign = await session(other);
    assert.deepEqual(
      await (await request("library", null, foreign)).json(),
      [],
    );
    assert.equal(
      (
        await request(
          "chat/Bots",
          { resource: items[0].id, prompt: "hi", thread },
          foreign,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "chat/Chat",
          { resource: items[1].id, prompt: "hi", thread },
          foreign,
        )
      ).status,
      403,
    );
    if (process.env.TEST_VECTOR) {
      const r = await (
        await request(
          "chat/Chat",
          { resource: "semantic", prompt: "hi", thread },
          foreign,
        )
      ).text();
      assert.match(r, /"sources":\[\]/);
    }
    assert.equal(
      (
        await request(
          "library",
          { kind: "Knowledge", title: "Team notes", body: "Restricted" },
          foreign,
        )
      ).status,
      200,
    );
    const teamDoc = (await (await request("library", null, foreign)).json())[0];
    assert.equal(
      (await request("library", { id: teamDoc.id, kind: "Knowledge" }, admin))
        .status,
      403,
    );
    assert.equal(
      (await request("library/index", { id: teamDoc.id }, admin)).status,
      403,
    );
    assert.equal(
      (await request("project/open", { path: "app.js" }, foreign)).status,
      403,
    );
    await request("logout", {}, user);
    assert.equal((await request("metrics", null, user)).status, 401);
  },
);

test("fixed read-only sources limit output and redact common credentials", async (t) => {
  const { readFeed, readFeedRecords, available } = await import("./features.mjs");
  const { classifySeverity } = await import("./security.mjs");
  const env = {
    KUBE_EVENTS_URL: "https://logs.example.org/events",
    ELASTIC_LOGS_URL: "https://logs.example.org/logs",
    REPO_FILE_URL: "https://git.example.org/source",
  };
  assert.deepEqual(available(["Security"], env), [
    "Kubernetes",
    "Elasticsearch",
  ]);
  assert.deepEqual(available(["Chat"], env), []);
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    if (url.pathname === "/source") return new Response("source code");
    const row = { message: "restart token=private", reason: "example" };
    return Response.json(
      url.pathname === "/logs"
        ? { hits: { hits: [{ _source: row }] } }
        : { items: [row] },
    );
  });
  for (const name of ["Kubernetes", "Elasticsearch"]) {
    const result = await readFeed(name, env);
    assert.match(result, /restart token=\[redacted\]/);
    assert.doesNotMatch(result, /private/);
    const records = await readFeedRecords(name, env);
    assert.equal(records.length, 1);
    assert.doesNotMatch(records[0].message, /private/);
    assert.match(records[0].message, /token=\[redacted\]/);
  }
  assert.equal(classifySeverity({ level: "Warning", message: "Container restarted" }), "medium");
  assert.equal(classifySeverity({ level: "Error", message: "CrashLoopBackOff" }), "high");
  assert.equal(classifySeverity({ level: "Critical", message: "OOMKilled" }), "critical");
  assert.equal(classifySeverity({ level: "Normal", message: "Scheduled" }), "info");
  assert.equal(await readFeed("Repository", env), "source code");
  await assert.rejects(
    readFeed("Repository", { REPO_FILE_URL: "http://localhost" }),
  );
  assert.equal(fetchMock.mock.callCount(), 5);
});

test("GitHub and GitLab edits use configured branch, paths and provider revision", async (t) => {
  const { project, repository } = await import("./integrations.mjs");
  const revision = "a".repeat(40);
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    if (options.method === "PUT") {
      const payload = JSON.parse(options.body);
      assert.equal(payload.branch, "virgo/demo");
      assert.equal(payload.sha || payload.last_commit_id, revision);
      return Response.json({});
    }
    return Response.json({
      sha: revision,
      last_commit_id: revision,
      size: 2,
      encoding: "base64",
      content: "aGk=",
    });
  });
  for (const source of ["github", "gitlab"]) {
    const env = {
      PROJECT_PROVIDER: source,
      PROJECT_NAME: "example/demo",
      PROJECT_FILES: "app.js",
      PROJECT_BRANCH: "virgo/demo",
      PROJECT_WRITE: "true",
    };
    const user = { modules: ["Coder"], team: "General" };
    assert.equal(project({ ...user, team: "External" }, env), undefined);
    assert.equal(project(user, { ...env, PROJECT_BRANCH: "main" }), undefined);
    const info = project(user, env);
    assert.equal((await repository(info, "app.js", null, env)).content, "hi");
    await assert.rejects(repository(info, "other.js", null, env));
    const change = { content: "updated", revision, message: "Edit" };
    await assert.rejects(
      repository({ ...info, write: false }, "app.js", change, env),
    );
    await repository(info, "app.js", change, env);
  }
  assert.equal(mock.mock.callCount(), 4);
});
