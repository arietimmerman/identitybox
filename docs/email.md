# Email delivery

The API sends login links and the background worker sends durable access
notifications through the same `MailDelivery` service. Configure the same email
settings in both processes. No additional daemon or SDK is required.

## Scaleway Transactional Email

```dotenv
MAIL_MAILER=scaleway
MAIL_FROM_ADDRESS=support@example.com
MAIL_FROM_NAME=Limosa Identitybox
SCALEWAY_DSN=scaleway+api://PROJECT_ID:API_SECRET_KEY@default?region=fr-par
```

The sender domain must be verified in the specified Scaleway project. Give a dedicated
IAM application the project-scoped `TransactionalEmailEmailApiCreate` permission;
it does not need infrastructure, domain configuration or email read permissions.


`MAILER_DSN` takes precedence over `SCALEWAY_DSN`. As an alternative to either DSN,
set `SCALEWAY_PROJECT_ID`, `SCALEWAY_TOKEN` and `SCALEWAY_REGION=fr-par`. DSN
credentials must be URL-encoded. The supported scheme is `scaleway+api` with host
`default`; requests always go to Scaleway's fixed HTTPS API endpoint. Invalid
provider, credentials, region or sender settings fail application startup.

The service POSTs sender, recipient, subject, text and HTML to the
[Scaleway Transactional Email API](https://www.scaleway.com/en/developers/api/transactional-email/emails).
Short subjects receive an `Identitybox:` prefix and short text bodies receive an
Identitybox signature to satisfy the provider minimum lengths. It uses a 10-second timeout and requires an accepted email acknowledgement. Provider
acceptance is not proof of inbox delivery. Delivery failures expose only a generic
error, without logging credentials, provider bodies, login links or recipients.
Durable access notifications retain their existing bounded retries; login-link
requests report delivery failure immediately. A timeout can be ambiguous, so
existing outbox retries can produce duplicate mail; there is no exactly-once
external delivery guarantee.

## Disabled delivery

`MAIL_MAILER=scaleway` selects native email delivery. `MAIL_MAILER=disabled` or an unset provider disables sending. Other providers are rejected at startup.

## GitHub deployment

In repository environment `production`, store `SCALEWAY_DSN` as a secret, and set
variables `MAIL_MAILER`, `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME`. The workflow
passes these through its private deployment JSON to root-only API/worker
systemd environment files. The transform supervisor receives no mail credential.
Use a dedicated mail API key, separate from infrastructure credentials. Replace
the GitHub DSN and redeploy to rotate the mail key.

Focused tests cover request construction, DSN restrictions, acknowledgement and
network failures, login-link delivery and notification
retry state. No real email is sent by these tests. Production checks can verify
startup configuration and IAM permissions without sending mail; an actual login
request is needed to verify end-to-end delivery to a mailbox.

## Message formatting

All outgoing messages share a branded HTML template and retain a plain-text alternative.
Tenant and tenant-manager login emails include an action button, a copyable link,
the 15-minute expiry and guidance for unrequested emails. Access notifications
use the same layout with their original message content. The template uses
presentation tables, inline CSS, system fonts and an Outlook fixed-width wrapper;
it requires no images, external stylesheets, scripts or web fonts. Dynamic text
and link attributes are HTML-escaped and action URLs must use HTTP or HTTPS.
Actual rendering in mail clients and inbox delivery require separate live checks.
