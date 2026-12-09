const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
test('sandboxed MCP App navigates approvals, confirms decisions and displays reports and metrics', async () => {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    await p.addInitScript(() => {
      if (window !== window.top) return;
      window.calls = [];
      window.send = (message) =>
        document
          .querySelector('iframe')
          .contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*');
      window.onmessage = ({ data: message }) => {
        if (message.method === 'ui/initialize') {
          send({
            id: message.id,
            result: {
              protocolVersion: message.params.protocolVersion,
              hostInfo: { name: 'Test', version: '1' },
              hostCapabilities: { serverTools: {}, updateModelContext: { text: {} } },
              hostContext: { theme: 'light' },
            },
          });
        } else if (message.method === 'ui/notifications/initialized') {
          window.ready = true;
        } else if (message.method === 'ui/update-model-context') {
          window.context = JSON.parse(message.params.content[0].text);
          send({ id: message.id, result: {} });
        } else if (message.method === 'tools/call') {
          const { name, arguments: args } = message.params;
          calls.push({ name, arguments: args });
          const structuredContent =
            name === 'show_approvals'
              ? { view: name, input: args, data: { items: [], limit: 25, total: 0, offset: 0 } }
              : { status: 201 };
          send({ id: message.id, result: { content: [], structuredContent } });
        }
      };
    });
    await p.route('http://localhost:30333/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: route.request().url().endsWith('/app')
          ? fs.readFileSync(path.join(__dirname, '../../../dist/mcp-app.html'), 'utf8')
          : `<iframe sandbox="allow-scripts" src="/app" width="800" height="700"></iframe>`,
      }),
    );
    await p.goto('http://localhost:30333/');
    await p.waitForFunction(() => window.ready);
    const frame = p.frameLocator('iframe');
    const show = async (view, data, search = '') =>
      p.evaluate(
        ({ view, data, search }) =>
          send({
            method: 'ui/notifications/tool-result',
            params: {
              content: [],
              structuredContent: { view, input: { search, offset: data.offset ?? 0 }, data },
            },
          }),
        { view, data, search },
      );
    const base = { total: 1, offset: 0, limit: 20 };
    const queue = {
      ...base,
      items: [
        {
          id: 'approval',
          requesterName: 'John Doe',
          canDecide: true,
          items: [
            {
              identityName: 'Recipient',
              targetName: 'Payroll',
              action: 'grant',
              status: 'pending',
              approvals: [{ id: 'approval', status: 'pending' }],
            },
          ],
        },
      ],
    };
    const first = queue.items[0];
    queue.total = 2;
    queue.items.push({
      ...first,
      id: 'second',
      items: [{ ...first.items[0], action: 'remove', targetName: 'Billing' }],
    });
    await show('show_approvals', queue);
    await frame.getByRole('heading', { name: 'Payroll' }).waitFor();
    await p.waitForFunction(() => window.context?.approvalId === 'approval');
    assert.equal(await frame.getByRole('searchbox').count(), 0);
    await p.locator('iframe').evaluate((el) => {
      el.width = '320';
    });
    assert.equal(
      await frame.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await frame.getByRole('button', { name: 'Next' }).click();
    await p.waitForFunction(() => window.context?.approvalId === 'second');
    await frame.getByText('Remove access').waitFor();
    await frame.getByRole('heading', { name: 'Billing' }).waitFor();
    assert.equal(await frame.getByRole('button', { name: 'Approve' }).count(), 0);
    await frame.getByRole('button', { name: 'Previous' }).click();
    await frame.getByRole('button', { name: 'Deny', exact: true }).click();
    await frame.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await p.evaluate(() => calls.length), 0);
    await frame.getByRole('button', { name: 'Approve', exact: true }).click();
    await frame.getByLabel('Comment (optional)').fill('Needed');
    await frame.getByRole('button', { name: 'Confirm approval' }).click();
    await p.waitForFunction(() => window.context?.decision === 'approve');
    await frame.getByText(/Decision recorded/).waitFor();
    assert.deepEqual(await p.evaluate(() => calls[0]), {
      name: 'decide_approval',
      arguments: { id: 'approval', decision: 'approve', comment: 'Needed' },
    });
    await frame.getByRole('button', { name: 'Continue reviewing' }).click();
    await p.waitForFunction(() => window.context?.approvalId === null);
    await frame.getByText('You have no pending approvals.').waitFor();
    assert.deepEqual(await p.evaluate(() => calls[1]), {
      name: 'show_approvals',
      arguments: { search: '', offset: 0 },
    });
    await show('show_certifications', {
      ...base,
      items: [
        {
          id: 'item',
          campaign_id: 'campaign',
          campaign_name: 'Annual',
          due_at: '2026-11-30',
          campaign_status: 'active',
          version: 5,
          can_decide: true,
          snapshot: { identityName: 'Reviewer test', targetName: 'Editor', entitlements: [] },
        },
      ],
    });
    await frame.getByText('Reviewer test · Editor').click();
    await frame.getByRole('button', { name: 'Revoke', exact: true }).click();
    await frame.getByRole('button', { name: 'Confirm revoke' }).click();
    await frame.getByText(/Decision recorded/).waitFor();
    assert.deepEqual(await p.evaluate(() => calls[2]), {
      name: 'decide_certification',
      arguments: {
        id: 'item',
        decision: 'revoke',
        version: 5,
        campaignId: 'campaign',
        comment: '',
      },
    });
    await show('show_report', {
      ...base,
      columns: [{ key: 'name', label: 'Person' }],
      items: [{ values: { name: '<b>John Doe</b>' } }],
    });
    await frame.getByRole('cell', { name: '<b>John Doe</b>' }).waitFor();
    await show('show_dashboard', {
      days: 7,
      asOf: '2026-11-18',
      inventory: { accounts: 34 },
      attention: { pendingApprovals: 2 },
      current: { accountsAdded: 4 },
      governance: { latest: null },
    });
    await frame.getByRole('meter', { name: 'Accounts', exact: true }).waitFor();
    assert.equal(
      await frame.getByRole('meter', { name: 'Accounts', exact: true }).getAttribute('value'),
      '34',
    );
    await show('show_approvals', { ...base, total: 0, items: [] }, 'Payroll');
    await frame.getByText('No matching approvals.').waitFor();
    await frame.getByRole('button', { name: 'Clear filter' }).click();
    await frame.getByText('You have no pending approvals.').waitFor();
    assert.deepEqual(await p.evaluate(() => calls[3]), {
      name: 'show_approvals',
      arguments: { search: '', offset: 0 },
    });
  } finally {
    await browser.close();
  }
});
