// Regenerate the committed PNGs after building the marketing pages.
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const bird = await readFile(path.join(root, 'brand/limosa-bird.png'), 'base64');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport: {width: 1200, height: 630}});
  const parser = await browser.newPage();
  await page.setContent(`<style>
    * {box-sizing:border-box}
    body {margin:0;height:630px;padding:62px 72px;background:#f8f6ee;color:#08234b;font-family:Arial,sans-serif;overflow:hidden}
    header {font-size:30px;font-weight:bold;letter-spacing:-1px}
    main {position:absolute;top:145px;bottom:120px;width:720px;display:flex;flex-direction:column;justify-content:center}
    small {color:#17615f;letter-spacing:3px;font-size:17px;font-weight:bold}
    h1 {font: bold 70px/1.03 Georgia,serif;letter-spacing:-2px;margin:18px 0 0;text-wrap:balance}
    img {position:absolute;width:365px;right:28px;top:192px}
    footer {position:absolute;bottom:50px;left:72px;right:72px;border-top:2px solid #afc4bb;padding-top:18px;color:#325659;font-size:21px}
  </style><header>Limosa Identitybox</header><main><small></small><h1></h1></main><img src="data:image/png;base64,${bird}"><footer></footer>`);
  for (const file of await readdir(root, {recursive:true})) {
    if (!file.endsWith('.html')) continue;
    await parser.setContent((await readFile(path.join(root,file),'utf8')).split('</head>')[0] + '</head>');
    const {title,route,image,host} = await parser.evaluate(() => {
      const url = new URL(document.querySelector('link[rel=canonical]').href);
      return {title: document.title.replace(/ — Limosa Identitybox$/, ''), route:url.pathname,
        image:new URL(document.querySelector('[property="og:image"]').content).pathname, host:url.host};
    });
    await page.locator('h1').evaluate((el,title) => el.textContent=title,title);
    await page.locator('small').evaluate((el,label) => el.textContent=label, route.startsWith('/integrations/') ? 'CONNECTOR GUIDE' : 'IDENTITY GOVERNANCE');
    await page.locator('footer').evaluate((el,host) => el.textContent=host,host);
    await page.screenshot({path:path.join(root,image)});
  }
} finally {
  await browser.close();
}
