import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

import { renderWorkflowText } from '../src/contracts/workflow-variables';

const app = new App({ name: 'Limosa Identitybox', version: '1.0.0' });
const root = document.querySelector('#view');
const status = document.querySelector('#status');
const dialog = document.querySelector('#decision');
let page;
let busy = false;

function node(tag, text) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = String(text);
  return element;
}
function button(label, action) {
  const el = node('button', label);
  el.type = 'button';
  el.onclick = action;
  return el;
}
function label(key) {
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function value(field) {
  if (field == null) return '—';
  return typeof field === 'object' ? JSON.stringify(field) : String(field);
}
function evidence(title, lines) {
  const el = node('details');
  el.append(node('summary', title));
  const list = node('ul');
  for (const line of lines) list.append(node('li', line));
  el.append(list);
  return el;
}
function approvalEvidence(card, item) {
  const responses = item.formResponses ?? {};
  const step = item.workflowSteps?.[item.currentStep];
  if (step?.instructions) card.append(node('p', renderWorkflowText(step.instructions, responses)));
  for (const step of item.workflowSteps ?? []) {
    if (step.type !== 'form') continue;
    const answers = responses[step.form.key]?.answers;
    if (!answers) continue;
    card.append(
      evidence(
        renderWorkflowText(step.form.title, responses),
        step.form.fields.map(
          (field) => renderWorkflowText(field.label, responses) + ' · ' + value(answers[field.key]),
        ),
      ),
    );
  }
}
function certificationEvidence(card, snapshot) {
  if (snapshot.source) card.append(node('p', 'Assignment source · ' + snapshot.source));
  if (snapshot.reason) card.append(node('p', snapshot.reason));
  if (snapshot.validUntil)
    card.append(node('p', 'Valid until ' + new Date(snapshot.validUntil).toLocaleDateString()));
  if (snapshot.entitlements?.length)
    card.append(
      evidence(
        'Entitlements under review',
        snapshot.entitlements.map(
          (e) => e.application_name + ' · ' + e.name + (e.privileged ? ' (privileged)' : ''),
        ),
      ),
    );
  if (snapshot.observations?.length)
    card.append(
      evidence(
        'Observed accounts',
        snapshot.observations.map(
          (o) =>
            o.username +
            ' · ' +
            (o.last_observed_at
              ? new Date(o.last_observed_at).toLocaleString()
              : 'Observation time unavailable'),
        ),
      ),
    );
}
function resultData(result) {
  if (result.isError) {
    const detail = result.structuredContent?.detail ?? result.content?.[0]?.text;
    throw new Error(value(detail || 'The operation failed.'));
  }
  return result.structuredContent;
}
async function call(name, args) {
  return resultData(await app.callServerTool({ name, arguments: args }));
}
async function load(changes = {}) {
  if (busy) return;
  busy = true;
  root.inert = true;
  status.textContent = 'Loading…';
  try {
    render(await call(page.view, { ...page.input, ...changes }));
  } catch (error) {
    status.textContent = error.message;
  } finally {
    root.inert = false;
    busy = false;
  }
}
function decide(title, subject, tool, args, card, onRecorded) {
  if (busy || dialog.open) return;
  const heading = node('h2', title);
  heading.id = 'decision-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const note = node('label', 'Comment (optional)');
  const comment = node('textarea');
  comment.maxLength = 2000;
  note.append(comment);
  const cancel = button('Cancel', () => dialog.close());
  const confirmation = { Approve: 'Confirm approval', Deny: 'Confirm denial' };
  const submit = button(confirmation[title] || 'Confirm ' + title.toLowerCase(), async () => {
    if (busy) return;
    busy = true;
    submit.disabled = cancel.disabled = true;
    try {
      await call(tool, { ...args, comment: comment.value });
      if (onRecorded) onRecorded();
      else {
        card.replaceWith(node('p', subject + ' · Decision recorded.'));
        status.textContent = 'Refresh to load the current queue.';
      }
    } catch (error) {
      if (tool === 'decide_approval' && page.view === 'show_approvals') {
        const attempted = page.data.items.find((row) => row.id === args.id);
        if (attempted) attempted.canDecide = false;
      }
      card.querySelectorAll('button').forEach((el) => {
        el.disabled = true;
      });
      status.textContent = error.message + ' Refresh the queue before deciding again.';
    } finally {
      busy = false;
      dialog.close();
    }
  });
  dialog.replaceChildren(heading, node('p', subject), note, cancel, submit);
  dialog.oncancel = (event) => {
    if (busy) event.preventDefault();
  };
  dialog.showModal();
}
function publishApprovalContext(context) {
  const supported = app.getHostCapabilities()?.updateModelContext;
  if (!supported?.structuredContent && !supported?.text) return;
  const params = supported.structuredContent
    ? { structuredContent: context }
    : { content: [{ type: 'text', text: JSON.stringify(context) }] };
  void app.updateModelContext(params).catch(() => {
    console.warn('The MCP host did not acknowledge the approval context update.');
  });
}
function approvals(index = 0) {
  const { items, offset, total } = page.data;
  const position = offset + index;
  const header = node('header');
  header.append(node('h1', 'Access approvals'));
  if (items.length) header.append(node('span', position + 1 + ' of ' + total));
  root.replaceChildren(header);
  if (page.input.search) {
    const filter = button('Clear filter', () => load({ search: '', offset: 0 }));
    const match = node('p', 'Matching “' + page.input.search + '” ');
    match.append(filter);
    root.append(match);
  }
  if (!items.length) {
    publishApprovalContext({ view: page.view, approvalId: null });
    root.append(
      node(
        'p',
        page.input.search
          ? 'No matching approvals.'
          : offset
            ? 'No more requests on this page.'
            : 'You have no pending approvals.',
      ),
      button(offset ? 'Back to first request' : 'Refresh', () => load({ offset: 0 })),
    );
    return;
  }
  const row = items[index];
  const item = row.items[0];
  const name = item.identityName || item.identityId;
  const target = item.targetName || item.targetId;
  const action = item.action === 'remove' ? 'Remove access' : 'Grant access';
  const subject = action + ' · ' + target + ' · ' + name;
  const card = node('article');
  const heading = node('h2', target);
  heading.tabIndex = -1;
  card.append(node('small', action), heading);
  const people = node('dl');
  people.append(
    node('dt', 'Requested for'),
    node('dd', name),
    node('dt', 'Requested by'),
    node('dd', row.requesterName),
  );
  card.append(people);
  if (row.comment) card.append(node('h3', 'Request comment'), node('p', row.comment));
  if (item.reason && item.reason !== row.comment)
    card.append(node('h3', 'Reason'), node('p', item.reason));
  approvalEvidence(card, item);
  const nav = node('nav');
  nav.setAttribute('aria-label', 'Approval navigation');
  function move(step) {
    const next = index + step;
    if (items[next]) {
      approvals(next);
      root.querySelector('h2').focus();
    } else void load({ offset: position + step });
  }
  if (position > 0) nav.append(button('Previous', () => move(-1)));
  if (position + 1 < total) nav.append(button('Next', () => move(1)));
  nav.append(button('Refresh', () => load({ offset: position })));
  if (
    row.canDecide &&
    item.status === 'pending' &&
    item.approvals.some((a) => a.id === row.id && a.status === 'pending')
  ) {
    const actions = node('footer');
    for (const [title, decision] of [
      ['Approve', 'approve'],
      ['Deny', 'reject'],
    ]) {
      actions.append(
        button(title, () =>
          decide(title, subject, 'decide_approval', { id: row.id, decision }, card, () => {
            const outcome = decision === 'approve' ? 'Approval recorded' : 'Denial recorded';
            root.replaceChildren(
              node('h1', outcome),
              node('p', subject),
              button(total > 1 ? 'Continue reviewing' : 'Check queue', () =>
                load({ offset: Math.max(0, Math.min(position, total - 2)) }),
              ),
            );
            publishApprovalContext({ view: page.view, approvalId: row.id, decision });
            status.textContent = 'Decision recorded.';
          }),
        ),
      );
    }
    card.append(actions);
  }
  root.append(card, nav);
  publishApprovalContext({ view: page.view, approvalId: row.id, action, target, recipient: name });
}
function certifications() {
  const form = node('div');
  form.setAttribute('role', 'search');
  const search = node('input');
  search.type = 'search';
  search.setAttribute('aria-label', 'Search assigned work');
  search.placeholder = 'Search assigned work';
  search.maxLength = 200;
  search.value = page.input.search;
  const apply = () => load({ search: search.value, offset: 0 });
  form.append(search, button('Search', apply));
  search.onkeydown = (event) => {
    if (event.key === 'Enter') void apply();
  };
  root.append(form);
  for (const row of page.data.items) {
    const item = row.snapshot;
    const subject = item.identityName + ' · ' + (item.targetName || item.targetId);
    const card = node('details');
    card.append(
      node('summary', subject),
      node('p', row.campaign_name + ' · Due ' + new Date(row.due_at).toLocaleDateString()),
    );
    certificationEvidence(card, item);
    if (row.can_decide && !row.decision && row.campaign_status === 'active') {
      for (const [title, decision] of [
        ['Keep', 'keep'],
        ['Revoke', 'revoke'],
      ]) {
        const args = { id: row.id, decision, campaignId: row.campaign_id, version: row.version };
        card.append(
          button(title, () => decide(title, subject, 'decide_certification', args, card)),
        );
      }
    }
    root.append(card);
  }
  paginate();
}
function paginate() {
  const { items, limit, offset, total } = page.data;
  root.append(
    node(
      'p',
      items.length
        ? offset + 1 + '–' + (offset + items.length) + ' of ' + total
        : 'No matching records.',
    ),
  );
  if (offset > 0)
    root.append(button('Previous', () => load({ offset: Math.max(0, offset - limit) })));
  if (offset + limit < total) root.append(button('Next', () => load({ offset: offset + limit })));
}
function report() {
  const { columns, items } = page.data;
  const table = node('table');
  const head = table.createTHead().insertRow();
  for (const column of columns) head.append(node('th', column.label));
  const body = table.createTBody();
  for (const item of items) {
    const row = body.insertRow();
    for (const column of columns) row.insertCell().textContent = value(item.values[column.key]);
  }
  const scroll = node('div');
  scroll.className = 'scroll';
  scroll.append(table);
  root.append(scroll);
  paginate();
}
function bars(title, metrics) {
  const entries = Object.entries(metrics).filter(([, count]) => Number.isFinite(count));
  if (!entries.length) return;
  const max = Math.max(1, ...entries.map(([, count]) => count));
  root.append(node('h2', title));
  for (const [key, count] of entries) {
    const line = node('div');
    line.className = 'metric';
    const meter = node('meter');
    meter.max = max;
    meter.value = count;
    meter.setAttribute('aria-label', label(key));
    line.append(node('span', label(key)), meter, node('span', count.toLocaleString()));
    root.append(line);
  }
}
function dashboard() {
  const d = page.data;
  root.append(
    node('p', 'Last ' + d.days + ' days · As of ' + new Date(d.asOf).toLocaleString()),
    button(d.days === 7 ? 'Show 30 days' : 'Show 7 days', () =>
      load({ days: d.days === 7 ? 30 : 7 }),
    ),
  );
  if (d.demoHistory || d.governance?.latest?.metrics.demoScenario)
    root.append(node('p', 'Includes simulated demo data.'));
  bars('Inventory', d.inventory);
  bars('Needs attention', d.attention);
  bars('Activity in the last ' + d.days + ' days', d.current);
  if (d.governance?.latest) {
    bars(
      'Governance snapshot · ' + new Date(d.governance.latest.capturedAt).toLocaleDateString(),
      d.governance.latest.metrics,
    );
    const history = d.governance.history ?? [];
    if (history.length > 1)
      bars(
        'Uncorrelated accounts over time',
        Object.fromEntries(
          history.map((s) => [
            new Date(s.capturedAt).toISOString().slice(0, 10),
            s.metrics.uncorrelatedAccounts,
          ]),
        ),
      );
  } else root.append(node('p', 'No governance snapshot has been collected.'));
}
const views = {
  show_approvals: ['Access approvals', approvals],
  show_certifications: ['Access reviews', certifications],
  show_dashboard: ['Administration dashboard', dashboard],
  show_report: ['Saved report', report],
  show_query_report: ['Report results', report],
};
function render(next) {
  const [title, draw] = views[next.view];
  if (page?.view === 'show_approvals' && next.view !== 'show_approvals')
    publishApprovalContext({ view: next.view, approvalId: null });
  page = next;
  dialog.close();
  root.replaceChildren(node('h1', title));
  status.textContent = '';
  root.classList.toggle('approvals', next.view === 'show_approvals');
  draw();
  if (next.view === 'show_approvals') return;
  root.append(button('Refresh', () => load()));
}
function theme(context) {
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
}
app.onhostcontextchanged = theme;
app.ontoolresult = (result) => {
  try {
    render(resultData(result));
  } catch (error) {
    if (page?.view === 'show_approvals') publishApprovalContext({ approvalId: null });
    root.replaceChildren();
    dialog.close();
    status.textContent = error.message;
  }
};
app
  .connect()
  .then(() => theme(app.getHostContext() ?? {}))
  .catch((error) => {
    status.textContent = 'Unable to connect to the MCP host. ' + error.message;
  });
