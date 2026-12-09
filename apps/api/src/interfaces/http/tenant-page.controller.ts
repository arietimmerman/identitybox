import {
  Controller,
  Get,
  Header,
  Injectable,
  Param,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { workspacePath } from '../../platform/config/workspace-paths';

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

export function demoPageHtml(html: string, demo: { id: string; name: string }, origin: string) {
  const title = `${demo.name} — Limosa Identitybox public demo`;
  const description =
    'Explore identities, access requests, roles and access reviews in the Limosa Identitybox public demo. Browse without signing in, or create your own workspace to try changes.';
  const url = new URL(`/${demo.id}/`, origin).href;
  const image = new URL('/social/limosa.png', origin).href;
  // Keep the built application's assets and shared image dimensions/alt text intact.
  const values: Record<string, string> = {
    description,
    'og:title': title,
    'og:description': description,
    'og:url': url,
    'og:image': image,
    'twitter:title': title,
    'twitter:description': description,
    'twitter:image': image,
  };
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/,
      () => `<link rel="canonical" href="${escapeHtml(url)}" />`,
    )
    .replace(/<meta\s+(?:name|property)="([^"]+)"\s+content="[^"]*"\s*\/?>/g, (tag, key: string) =>
      values[key] === undefined
        ? tag
        : `<meta ${key.startsWith('og:') ? 'property' : 'name'}="${key}" content="${escapeHtml(values[key])}" />`,
    );
}

@Injectable()
export class WebHtmlShell {
  async read() {
    const html = await readFile(workspacePath('apps/web/dist/index.html'), 'utf8');
    const release = process.env.PRODUCT_RELEASE;
    if (
      (process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE) &&
      release &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(release)
    )
      return html
        .replace(/(?:\.\/|\/)assets\//g, `/_releases/${release}/assets/`)
        .replace('</head>', `<meta name="identitybox-release" content="${release}" /></head>`);
    return html;
  }
}

@Controller('tenant-pages')
export class TenantPageController {
  constructor(
    private readonly source: DataSource,
    private readonly shell: WebHtmlShell,
  ) {}

  @Get(':tenantId')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async page(@Param('tenantId', new ParseUUIDPipe()) tenantId: string) {
    // This narrowly scoped function exposes only ready, public demos. Never query
    // private tenant names or use a request Host header to build public URLs.
    const [demo] = await this.source.query('SELECT * FROM public_demo($1)', [tenantId]);
    const html = await this.shell.read();
    if (!demo) return html;
    const origin = process.env.APP_ORIGIN;
    if (!origin) throw new ServiceUnavailableException('APP_ORIGIN is required');
    return demoPageHtml(html, demo, origin);
  }
}
