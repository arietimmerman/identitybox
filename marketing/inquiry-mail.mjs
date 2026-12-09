const mailbox = /^[^\s@<>,;:"\\\x00-\x1f\x7f]+@[^\s@<>,;:"\\\x00-\x1f\x7f]+\.[^\s@<>,;:"\\\x00-\x1f\x7f]+$/u;
export function validMailbox(value) {
  return typeof value === 'string' && value.length <= 254 && mailbox.test(value);
}

export async function sendInquiry(inquiry, env = process.env, request = fetch) {
  if (!validMailbox(env.MARKETING_CONTACT_TO) || !validMailbox(env.MAIL_FROM_ADDRESS)) {
    throw new Error('Configure the marketing sender and contact inbox');
  }
  let project, token;
  try {
    const dsn = new URL(env.MARKETING_SCALEWAY_DSN);
    if (dsn.protocol !== 'scaleway+api:' || dsn.host !== 'default' ||
        !['', '/'].includes(dsn.pathname) || dsn.hash ||
        (dsn.searchParams.get('region') || 'fr-par') !== 'fr-par') throw new Error();
    project = decodeURIComponent(dsn.username);
    token = decodeURIComponent(dsn.password);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(project) || !token || /[\r\n]/.test(token)) throw new Error();
  } catch {
    throw new Error('Invalid marketing mail credential');
  }

  const text = `From: ${inquiry.name} <${inquiry.email}>\nReference: ${inquiry.id}\n\n${inquiry.message}`;
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const response = await request('https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails', {
    method: 'POST',
    redirect: 'error',
    headers: {'Content-Type': 'application/json', 'X-Auth-Token': token},
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      project_id: project,
      from: {email: env.MAIL_FROM_ADDRESS, name: 'Limosa Identitybox'},
      to: [{email: env.MARKETING_CONTACT_TO}],
      additional_headers: [{key: 'Reply-To', value: inquiry.email}, {key: 'Auto-Submitted', value: 'auto-generated'}],
      subject: `Limosa Identitybox website – ${inquiry.kind} inquiry`,
      text,
      html: `<pre>${escaped}</pre>`,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Marketing mail rejected');
  }
  const {emails} = await response.json();
  const email = emails?.[0];
  if (emails?.length !== 1 || !email?.id || !['new', 'sending', 'sent'].includes(email.status)) {
    throw new Error('Missing marketing mail acknowledgement');
  }
  return email.id;
}
