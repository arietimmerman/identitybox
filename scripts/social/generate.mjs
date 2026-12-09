import { chromium } from 'playwright';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
const root = new URL('../../', import.meta.url);
const destinations = ['apps/web/public/', 'marketing/public/'];
const source = await readFile(new URL('scripts/brand/limosa-bird-source.png', root));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const assets = await page.evaluate(async (base64) => {
    const image = new Image(); image.src = 'data:image/png;base64,' + base64; await image.decode();
    const scan = document.createElement('canvas'); scan.width = image.width; scan.height = image.height;
    const ctx = scan.getContext('2d'); ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, scan.width, scan.height).data;
    let left = scan.width, top = scan.height, right = 0, bottom = 0;
    for (let y = 0; y < scan.height; y++) for (let x = 0; x < scan.width; x++) {
      if (pixels[(y * scan.width + x) * 4 + 3] > 128) {
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    const w = right-left+1, h = bottom-top+1;
    function render(size, tile = false) {
      const canvas = document.createElement('canvas'); canvas.width = size;
      canvas.height = tile ? size : Math.round(size * h / w);
      const c = canvas.getContext('2d');
      const padding = tile ? Math.max(2, Math.round(size*.12)) : 0;
      const scale = Math.min((canvas.width-padding*2)/w, (canvas.height-padding*2)/h);
      c.drawImage(image,left,top,w,h,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale);
      c.globalCompositeOperation='source-in'; c.fillStyle=tile?'#ffffff':'#08234b';c.fillRect(0,0,canvas.width,canvas.height);
      if(tile){c.globalCompositeOperation='destination-over';c.fillStyle='#08234b';c.fillRect(0,0,size,size);}
      return canvas.toDataURL('image/png').split(',')[1];
    }
    return {'limosa-bird.png':render(1024),'favicon-16.png':render(16,true),'favicon-32.png':render(32,true),'apple-touch-icon.png':render(180,true),'icon-192.png':render(192,true),'icon-512.png':render(512,true)};
  },source.toString('base64'));
  for (const destination of destinations) {
    await mkdir(new URL(destination+'brand/',root),{recursive:true});
    await mkdir(new URL(destination+'social/',root),{recursive:true});
    for (const [name,data] of Object.entries(assets)) await writeFile(new URL(destination+'brand/'+name,root),Buffer.from(data,'base64'));
    await writeFile(new URL(destination+'site.webmanifest',root),JSON.stringify({name:'Limosa Identitybox',short_name:'Identitybox',icons:[{src:'/brand/icon-192.png',sizes:'192x192',type:'image/png'},{src:'/brand/icon-512.png',sizes:'512x512',type:'image/png'}],theme_color:'#08234b',background_color:'#ffffff',display:'browser'},null,2)+'\n');
  }
  await page.goto(new URL('./card.html',import.meta.url).href); await page.locator('img').evaluate(img=>img.decode());
  const card = await page.screenshot();
  for(const destination of destinations){
    await writeFile(new URL(destination+'social/limosa.png',root),card);
    await copyFile(new URL(destination+'brand/icon-512.png',root),new URL(destination+'social/limosa-avatar.png',root));
  }
  // Preserve existing shared URLs while replacing their visual identity.
  await writeFile(new URL('apps/web/public/social/identitybox.png',root),card);
} finally { await browser.close(); }
console.log('Generated Identitybox icons, 1200×630 social cards and square social avatars for app and marketing.');
