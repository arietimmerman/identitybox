import type { EmailMessage } from './mail-delivery';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!;
  });
}

/** All dynamic content is plain text; templates never accept caller-supplied HTML. */
export function renderEmailHtml(message: EmailMessage): string {
  let action = '';
  if (message.url) {
    const url = new URL(message.url);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid email action URL');
    const href = escapeHtml(message.url);
    action = `<table role="presentation" border="0" cellspacing="0" cellpadding="0"><tr><td bgcolor="#244fc4" style="padding:14px 24px;border-radius:4px;"><a href="${href}" style="font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(message.actionLabel || 'Open Identitybox')}</a></td></tr></table>
<p style="margin:24px 0 8px;font-size:14px;line-height:22px;">If the button does not work, copy and paste this link into your browser:</p>
<p style="margin:0;font-size:14px;line-height:22px;word-break:break-all;overflow-wrap:anywhere;"><a href="${href}" style="color:#244fc4;text-decoration:underline;">${href}</a></p>`;
  }
  const content = escapeHtml(message.text).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(message.subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f3f5f8;color:#202939;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="#f3f5f8"><tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:600px;border:1px solid #dce1e8;">
<tr><td style="padding:24px 28px;border-bottom:1px solid #dce1e8;font-size:20px;font-weight:bold;color:#244fc4;">Identitybox</td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:26px;word-wrap:break-word;">
<h1 style="margin:0 0 20px;font-size:24px;line-height:32px;color:#202939;">${escapeHtml(message.subject)}</h1>
<p style="margin:0 0 24px;">${content}</p>${action}</td></tr>
<tr><td style="padding:20px 28px;border-top:1px solid #dce1e8;font-size:12px;line-height:18px;color:#526075;">Sent by Identitybox</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
