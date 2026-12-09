// Run from the repository root. Requires the local product frontend and database.
const path = require("node:path");
const fs = require("node:fs/promises");
const root = path.resolve(__dirname, "../..");
process.env.TS_NODE_PROJECT = path.join(root, "apps/api/tsconfig.json");
process.env.NODE_ENV = "development";
process.env.API_ERROR_LOG_FILE =
  "/tmp/identitybox-marketing-capture-errors.log";
require("ts-node/register/transpile-only");
require("reflect-metadata");
const {
  adminSource,
} = require("../../apps/api/src/platform/database/data-source");
const {
  createTenant,
} = require("../../apps/api/src/modules/tenants/tenant-create");
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  for (const key of ["DATABASE_URL", "ADMIN_DATABASE_URL"]) {
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(
        new URL(process.env[key]).hostname,
      )
    )
      throw Error("Screenshot fixtures require a loopback-only local database");
  }
  // Keep fixtures and schema changes isolated from the developer's existing tenants.
  const bootstrap = await adminSource().initialize();
  try {
    const rows = await bootstrap.query(
      "SELECT 1 FROM pg_database WHERE datname='identitybox_marketing_screenshots'",
    );
    if (!rows.length)
      await bootstrap.query(
        "CREATE DATABASE identitybox_marketing_screenshots",
      );
  } finally {
    await bootstrap.destroy();
  }
  for (const key of ["DATABASE_URL", "ADMIN_DATABASE_URL"]) {
    const url = new URL(process.env[key]);
    url.pathname = "/identitybox_marketing_screenshots";
    process.env[key] = url.toString();
  }
  const source = await adminSource().initialize();
  await source.runMigrations({ transaction: "all" });
  let tenant;
  try {
    [tenant] = await source.query(
      "SELECT id FROM tenants WHERE name='Acme · Marketing examples'",
    );
    if (!tenant)
      tenant = await createTenant(
        source,
        "Acme · Marketing examples",
        "johndoe@example.com",
        true,
      );
    await source.transaction(async (m) => {
      await m.query(
        "SELECT set_config('app.tenant_id',$1,true),set_config('app.actor','marketing:screenshot-fixtures',true)",
        [tenant.id],
      );
      await m.query(
        "UPDATE tenants SET credential_provider_links=$2 WHERE id=$1",
        [
          tenant.id,
          JSON.stringify({
            "acme-azure": "Acme · Azure Key Vault",
            "acme-aws": "Acme · AWS Secrets Manager",
          }),
        ],
      );
      await m.query(
        "UPDATE identities SET display_name='John Doe' WHERE tenant_id=$1 AND email='johndoe@example.com'",
        [tenant.id],
      );
      await m.query(
        "UPDATE users SET identity_id=(SELECT id FROM identities WHERE tenant_id=$1 AND email='johndoe@example.com') WHERE tenant_id=$1 AND email='johndoe@example.com'",
        [tenant.id],
      );
    });
  } finally {
    await source.destroy();
  }
  // Only the temporary capture API sees these nonfunctional provider aliases.
  process.env.CREDENTIAL_PROVIDERS = JSON.stringify({
    "acme-azure": {
      tenantId: tenant.id,
      type: "azure-key-vault",
      vaultUrl: "https://acme-example.vault.azure.net",
      secrets: {
        "hr-api-token": "example-hr-token",
        "directory-client-secret": "example-directory-secret",
        "scim-provisioning-token": "example-scim-token",
      },
    },
    "acme-aws": {
      tenantId: tenant.id,
      type: "aws-secrets-manager",
      region: "eu-west-1",
      secrets: {
        "engineering-api-token": "example/engineering",
        "service-desk-token": "example/service-desk",
      },
    },
  });
  const { createApp } = require("../../apps/api/src/main");
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = await app.getUrl();
  let browser;
  try {
    const auth = await fetch(api + "/auth/development-login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-tenant-id": tenant.id },
      body: JSON.stringify({ email: "johndoe@example.com" }),
    });
    if (!auth.ok) throw Error("John Doe login failed: " + auth.status);
    const { token } = await auth.json();
    const headers = {
      "content-type": "application/json",
      "x-tenant-id": tenant.id,
      authorization: "Bearer " + token,
    };
    const session = await (
      await fetch(api + "/auth/session", { headers })
    ).json();
    if (!session.userId || session.anonymousDemo || !session.isAdmin)
      throw Error("Expected an authenticated John Doe administrator");
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
      deviceScaleFactor: 1,
    });
    await page.route(
      /^http:\/\/localhost:5173\/(?:auth|api)\//,
      async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: api + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await page.addInitScript(
      ({ id, token }) =>
        sessionStorage.setItem("identitybox.token." + id, token),
      { id: tenant.id, token },
    );
    await fs.mkdir(path.join(root, "marketing/public/screenshots"), {
      recursive: true,
    });

    const call = async (
      path,
      body,
      method = body ? "POST" : "GET",
      authHeaders = headers,
    ) => {
      const response = await fetch(api + "/api/v1/" + path, {
        method,
        headers: authHeaders,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await response.json();
      if (!response.ok)
        throw Error(path + ": " + response.status + " " + JSON.stringify(data));
      return data;
    };
    const db = await adminSource().initialize();
    let people, role;
    try {
      await db.transaction(async (m) => {
        await m.query(
          "SELECT set_config('app.tenant_id',$1,true),set_config('app.actor','workflow:synthetic-test',true)",
          [tenant.id],
        );
        people = await m.query(
          "SELECT u.email,u.identity_id AS id FROM users u JOIN identities i ON i.tenant_id=u.tenant_id AND i.id=u.identity_id WHERE u.tenant_id=$1 AND i.status='active' AND platform_user_enabled(u.tenant_id,u.id) ORDER BY u.email",
          [tenant.id],
        );
        [role] = await m.query(
          "INSERT INTO roles(tenant_id,name) VALUES($1,$2) RETURNING id",
          [tenant.id, "Project Atlas · " + Date.now()],
        );
      });
    } finally {
      await db.destroy();
    }
    const john = people.find((p) => p.email === "johndoe@example.com");
    const others = people.filter((p) => p.id !== john.id);
    assert.ok(others.length >= 2);
    const requester = others[0],
      second = others[1];
    const login = async (person) => {
      const response = await fetch(api + "/auth/development-login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": tenant.id,
        },
        body: JSON.stringify({ email: person.email }),
      });
      assert.equal(response.status, 201);
      return {
        ...headers,
        authorization: "Bearer " + (await response.json()).token,
      };
    };
    const requesterHeaders = await login(requester),
      secondHeaders = await login(second);
    const steps = [
      {
        type: "form",
        form: {
          key: "context",
          title: "Tell us about your project",
          description:
            "Help the reviewers understand how you will use this access.",
          fields: [
            {
              key: "reason",
              label: "What will you use this access for?",
              type: "textarea",
              required: true,
            },
            {
              key: "sensitive",
              label: "Will you work with sensitive data?",
              type: "checkbox",
              required: true,
            },
            {
              key: "team",
              label: "Project team",
              type: "select",
              options: ["Engineering", "Finance", "Operations"],
              required: true,
            },
          ],
        },
      },
      {
        type: "approval",
        mode: "serial",
        instructions: "Review the project: {{forms.context.reason}}",
        approvers: [
          { type: "identity", identityId: john.id },
          { type: "identity", identityId: second.id },
        ],
      },
      {
        type: "approval",
        mode: "parallel",
        parallelPolicy: "all",
        approvers: [
          { type: "identity", identityId: john.id },
          { type: "identity", identityId: second.id },
        ],
        when: {
          form: "context",
          field: "sensitive",
          operator: "equals",
          value: true,
        },
      },
      {
        type: "form",
        form: {
          key: "confirmation",
          title: "Confirm your start date",
          description: "Confirm the start date for {{forms.context.team}}.",
          fields: [
            {
              key: "date",
              label: "When do you need access?",
              type: "date",
              required: true,
            },
          ],
        },
      },
      {
        type: "notification",
        recipients: [{ type: "requester" }],
        title: "Project access reviewed · {{forms.context.team}}",
        message: "Project: {{forms.context.reason}}",
      },
    ];
    const workflowName = "Project access · Manager and security review";
    const existing = (await call("access-request-admin/workflows")).find(
      (w) => w.name === workflowName,
    );
    const workflow = await call(
      existing
        ? "access-request-admin/workflows/" + existing.id
        : "access-request-admin/workflows",
      {
        name: workflowName,
        steps,
        ...(existing ? { version: existing.version } : {}),
      },
    );
    await call("access-request-admin/bindings", {
      bindings: [
        { targetType: "role", targetId: role.id, workflowId: workflow.id },
      ],
    });
    const testResult = await call("access-request-admin/workflow-test", {
      name: workflow.name,
      steps,
      forms: {
        context: {
          reason: "Project Atlas",
          sensitive: false,
          team: "Engineering",
        },
        confirmation: { date: "2026-12-01" },
      },
    });
    assert.equal(testResult.trace[2].status, "skipped");
    const request = await call(
      "access-requests",
      {
        identityIds: [requester.id],
        targets: [{ targetType: "role", targetId: role.id }],
      },
      "POST",
      requesterHeaders,
    );
    const item = request.items[0];
    assert.equal(item.currentStep, 0);
    const tasks = await call(
      "access-requests/form-tasks",
      null,
      "GET",
      requesterHeaders,
    );
    assert.ok(tasks.items.some((r) => r.items[0].id === item.id));
    const forbidden = await fetch(
      api + "/api/v1/access-requests/items/" + item.id + "/form",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          stepIndex: 0,
          answers: { reason: "No", sensitive: true, team: "Finance" },
        }),
      },
    );
    assert.equal(forbidden.status, 404);
    const requestPage = await browser.newPage();
    const requestErrors = [];
    requestPage.on("pageerror", (e) => requestErrors.push(e.message));
    await requestPage.route(
      /^http:\/\/localhost:5173\/(?:auth|api)\//,
      async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: api + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await requestPage.addInitScript(
      ({ id, token }) =>
        sessionStorage.setItem("identitybox.token." + id, token),
      { id: tenant.id, token: requesterHeaders.authorization.slice(7) },
    );
    await requestPage.goto(
      "http://localhost:5173/" + tenant.id + "/#access-requests",
    );
    await requestPage
      .getByRole("button", { name: "My requests", exact: true })
      .click();
    const formTask = requestPage.locator(`[data-request-item-id="${item.id}"]`);
    await formTask
      .getByLabel("What will you use this access for?")
      .fill("Project Atlas analysis");
    await formTask
      .getByLabel("Will you work with sensitive data?")
      .selectOption("true");
    await formTask.getByLabel("Project team").selectOption("Engineering");
    const responsePromise = requestPage.waitForResponse(
      (r) =>
        r.url().includes("/items/" + item.id + "/form") &&
        r.request().method() === "POST",
    );
    await formTask
      .getByRole("button", { name: "Submit and continue", exact: true })
      .click();
    const submissionResponse = await responsePromise;
    assert.equal(submissionResponse.status(), 201);
    const submitted = await submissionResponse.json();
    await formTask.waitFor({ state: "detached" });
    assert.deepEqual(requestErrors, []);
    await requestPage.unrouteAll({ behavior: "wait" });
    await requestPage.close();
    console.log(
      "Requester browser passed: pending form queue, typed field entry and successful submission.",
    );
    assert.equal(submitted.items[0].currentStep, 1);
    const duplicate = await fetch(
      api + "/api/v1/access-requests/items/" + item.id + "/form",
      {
        method: "POST",
        headers: requesterHeaders,
        body: JSON.stringify({
          stepIndex: 0,
          answers: {
            reason: "Duplicate",
            sensitive: false,
            team: "Engineering",
          },
        }),
      },
    );
    assert.equal(duplicate.status, 409);
    // A later workflow edit must not change the request snapshot.
    await call("access-request-admin/workflows/" + workflow.id, {
      name: workflow.name,
      version: workflow.version,
      steps: steps.map((s, i) =>
        i === 0
          ? {
              ...s,
              form: {
                ...s.form,
                title: "Tell us about your project · Updated",
              },
            }
          : s,
      ),
    });
    const approval = (who) =>
      submitted.items[0].approvals.find((a) => a.approverIdentityId === who.id);
    assert.equal(approval(second).status, "waiting");
    await call("access-requests/approvals/" + approval(john).id + "/decision", {
      decision: "approve",
    });
    const parallel = await call(
      "access-requests/approvals/" + approval(second).id + "/decision",
      { decision: "approve" },
      "POST",
      secondHeaders,
    );
    assert.equal(parallel.items[0].currentStep, 2);
    const peers = parallel.items[0].approvals.filter((a) => a.stepIndex === 2);
    assert.ok(peers.every((a) => a.status === "pending"));
    const afterFirst = await call(
      "access-requests/approvals/" +
        peers.find((a) => a.approverIdentityId === john.id).id +
        "/decision",
      { decision: "approve" },
    );
    assert.equal(afterFirst.items[0].currentStep, 2);
    const afterApproval = await call(
      "access-requests/approvals/" +
        peers.find((a) => a.approverIdentityId === second.id).id +
        "/decision",
      { decision: "approve" },
      "POST",
      secondHeaders,
    );
    assert.equal(afterApproval.items[0].currentStep, 3);
    const finished = await call(
      "access-requests/items/" + item.id + "/form",
      { stepIndex: 3, answers: { date: "2026-12-01" } },
      "POST",
      requesterHeaders,
    );
    assert.equal(finished.items[0].status, "approved");
    assert.equal(
      finished.items[0].variables["forms.context.reason"],
      "Project Atlas analysis",
    );
    assert.equal(finished.items[0].variables["forms.context.sensitive"], true);
    const notifications = await call(
      "access-requests/notifications",
      null,
      "GET",
      requesterHeaders,
    );
    assert.ok(
      notifications.some(
        (n) =>
          n.itemId === item.id &&
          n.message === "Project: Project Atlas analysis" &&
          n.subject === "Project access reviewed · Engineering",
      ),
    );

    assert.equal(
      finished.items[0].workflowSteps[0].form.title,
      "Tell us about your project",
    );
    assert.equal(
      finished.items[0].formResponses.context.answers.reason,
      "Project Atlas analysis",
    );
    console.log(
      "Live API passed: form pause, requester authorization, duplicate rejection, snapshot isolation, serial and parallel approvals, post-approval form, fulfillment handoff.",
    );
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(
      "http://localhost:5173/" + tenant.id + "/#access-request-admin",
    );
    await page.locator(".workspace-logout").waitFor();
    await page.getByRole("button", { name: /^Workflows/ }).click();
    await page
      .getByRole("button", { name: "Edit " + workflow.name, exact: true })
      .last()
      .click();
    await page.getByLabel("Visual workflow").waitFor();
    const workspace = page.locator(".workflow-workspace");
    const panelGeometry = () => workspace.evaluate((editor) =>
      [editor, ...editor.children].map((panel) => {
        const bounds = panel.getBoundingClientRect();
        return [bounds.x, bounds.top - editor.getBoundingClientRect().top, bounds.width, bounds.height];
      }),
    );
    const overviewGeometry = await panelGeometry();
    await page
      .getByRole("button", { name: "Configure step 2: approval", exact: true })
      .click();
    assert.deepEqual(await panelGeometry(), overviewGeometry);
    await page
      .getByLabel("Instructions for reviewers", { exact: true })
      .fill("Please review: ");
    await page
      .getByLabel("Insert form answer into Instructions for reviewers", {
        exact: true,
      })
      .selectOption("forms.context.reason");
    assert.equal(
      await page
        .getByLabel("Instructions for reviewers", { exact: true })
        .inputValue(),
      "Please review: {{forms.context.reason}}",
    );
    await page
      .getByRole("button", { name: "Save workflow", exact: true })
      .click();
    await page
      .getByText(
        "Workflow saved. Requests already in progress keep their existing workflow.",
        { exact: true },
      )
      .waitFor();
    await page
      .getByRole("button", { name: "Configure step 2: approval", exact: true })
      .click();
    await page
      .getByLabel("Instructions for reviewers", { exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(
        root,
        "marketing/public/screenshots/workflow-variables.png",
      ),
    });
    const testPanel = page.locator("details").filter({
      has: page.locator("summary", { hasText: "Test this workflow" }),
    });
    await testPanel.locator("summary").first().click();
    await testPanel
      .getByLabel("What will you use this access for?")
      .fill("Project Atlas");
    await testPanel
      .getByLabel("Will you work with sensitive data?")
      .selectOption("false");
    await testPanel.getByLabel("Project team").selectOption("Engineering");
    await testPanel.getByLabel("When do you need access?").fill("2026-12-01");
    await testPanel
      .getByRole("button", { name: "Run test", exact: true })
      .click();
    await testPanel
      .getByText("Please review: Project Atlas", { exact: true })
      .waitFor();
    await testPanel
      .getByText("Project: Project Atlas", { exact: true })
      .waitFor();
    await testPanel
      .getByText("Confirm the start date for Engineering.", { exact: true })
      .first()
      .waitFor();
    await testPanel.locator("summary").first().click();
    console.log(
      "Variables passed: picker insertion and persistence, typed API values, resolved live notification, and matching workflow test outputs.",
    );

    await page
      .getByLabel("Visual workflow")
      .getByRole("button", { name: "Configure step 1: form", exact: true })
      .click();
    await page.getByLabel("Visual workflow").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(root, "marketing/public/screenshots/workflow-forms.png"),
    });
    await page
      .getByRole("button", { name: "Preview form", exact: true })
      .click();
    await page.getByText("Preview only · answers are not saved").waitFor();
    const previewDialog = page.getByRole("dialog", {
      name: "Form preview",
      exact: true,
    });
    const bounds = await previewDialog.boundingBox();
    assert.deepEqual(
      { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      { x: 0, y: 0, width: 1440, height: 1000 },
    );
    assert.equal(
      await previewDialog.evaluate((dialog) =>
        dialog.contains(document.elementFromPoint(300, 500)),
      ),
      true,
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await previewDialog.evaluate((dialog) =>
        dialog.contains(document.activeElement),
      ),
      true,
    );
    await page.screenshot({
      path: path.join(
        root,
        "marketing/public/screenshots/workflow-form-preview.png",
      ),
    });
    let previewWrites = 0;
    const trackWrites = (request) => {
      if (request.method() !== "GET" && request.url().includes("/api/"))
        previewWrites++;
    };
    page.on("request", trackWrites);
    await previewDialog
      .getByLabel("What will you use this access for?")
      .fill("Project Atlas analysis");
    await previewDialog
      .getByLabel("Will you work with sensitive data?")
      .selectOption("false");
    await previewDialog.getByLabel("Project team").selectOption("Engineering");
    await previewDialog
      .getByRole("button", { name: "Submit and continue", exact: true })
      .click();
    await previewDialog
      .getByRole("status")
      .filter({ hasText: "Preview complete." })
      .waitFor();
    assert.equal(previewWrites, 0);
    page.off("request", trackWrites);
    await page
      .getByRole("button", { name: "← Back to editor", exact: true })
      .click();
    await page
      .getByLabel("Form title", { exact: true })
      .fill("Project context");
    await page
      .getByRole("button", { name: "＋ Short answer", exact: true })
      .click();
    assert.deepEqual(await panelGeometry(), overviewGeometry);
    assert.equal(
      await page.getByText("Question 4", { exact: true }).count(),
      1,
    );
    await page
      .getByRole("button", { name: "Save workflow", exact: true })
      .click();
    await page
      .getByText(
        "Workflow saved. Requests already in progress keep their existing workflow.",
        { exact: true },
      )
      .waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByLabel("Visual workflow")
      .getByRole("button", { name: "Configure step 1: form", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Preview form", exact: true })
      .click();
    assert.equal(
      await previewDialog.evaluate(
        (dialog) => dialog.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    assert.equal(await previewDialog.getByRole("status").count(), 0);
    assert.equal(
      await previewDialog
        .getByLabel("What will you use this access for?")
        .inputValue(),
      "",
    );
    const mobileBounds = await previewDialog.boundingBox();
    assert.deepEqual(
      {
        x: mobileBounds.x,
        y: mobileBounds.y,
        width: mobileBounds.width,
        height: mobileBounds.height,
      },
      { x: 0, y: 0, width: 390, height: 844 },
    );
    await page.screenshot({
      path: "/tmp/workflow-forms-mobile.png",
      fullPage: false,
    });
    await page.keyboard.press("Escape");
    await previewDialog.waitFor({ state: "hidden" });
    assert.equal(
      await page
        .getByRole("button", { name: "Preview form", exact: true })
        .evaluate((button) => document.activeElement === button),
      true,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Browser passed: authenticated John Doe editor, form preview, add question, save, mobile layout; no page errors.",
    );
    await page.unrouteAll({ behavior: "wait" });
    await fetch(api + "/auth/logout", { method: "POST", headers, body: "{}" });
  } finally {
    if (browser) await browser.close();
    await app.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
