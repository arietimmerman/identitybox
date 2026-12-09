import http from 'node:http';
import {readFile, mkdir, appendFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sendInquiry, validMailbox} from './inquiry-mail.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
// Exclusive slot creation bounds attempts across concurrent requests and restarts.
export async function reserveMailAttempt(dataDir, limit, now = new Date()) {
 if (!Number.isInteger(limit) || limit < 1 || limit > 300) return false;
 const directory = path.join(dataDir, 'mail-attempts', now.toISOString().slice(0,7));
 await mkdir(directory, {recursive:true, mode:0o700});
 for (let slot=1; slot<=limit; slot++) {
   try {
     await mkdir(path.join(directory, String(slot)), {mode:0o700});
     return true;
   } catch (error) {
     if (error.code !== 'EEXIST') throw error;
   }
 }
 return false;
}

export function createServer({dataDir=process.env.DATA_DIR || path.join(root,'data'),origin=process.env.PUBLIC_ORIGIN || 'http://localhost:3090',monthlyLimit=Number(process.env.MARKETING_MAIL_MONTHLY_LIMIT || 0),deliverInquiry=sendInquiry}={}) {
 const limits=new Map();
 return http.createServer(async(req,res)=>{
 const send=(status,body,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(body)};
 try {
 const url=new URL(req.url,origin);
 if(req.method==='GET' && url.pathname==='/health') return send(200,'{"ok":true}');
 if(req.method==='GET' && url.pathname==='/api/updates') return send(200,await readFile(path.join(root,'content/updates.json'),'utf8'));
 if(req.method==='POST' && url.pathname==='/api/requests') {
 if(req.headers.origin!==origin || !req.headers['content-type']?.startsWith('application/json')) return send(403,'{"error":"Request not allowed"}');
 const key=req.socket.remoteAddress,now=Date.now();
 for(const [ip,v] of limits) if(now-v.start>3600000) limits.delete(ip);
 const rate=limits.get(key)||{start:now,count:0};limits.set(key,rate);
 if(++rate.count>10) return send(429,'{"error":"Please try again later"}');
 let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>12000)return send(413,'{"error":"Message too long"}');}
 let input;try{input=JSON.parse(body)}catch{return send(400,'{"error":"Invalid request"}')}
 if(!input || typeof input!=='object') return send(400,'{"error":"Invalid request"}');
 if(Object.keys(input).some(key=>!['email','name','message','kind','website'].includes(key)))return send(400,'{"error":"Unexpected form field"}');
 if(input.website) return send(202,'{"accepted":true}');
 const {email,name,message,kind}=input;
 if(!validMailbox(email)||typeof name!=='string'||!name.trim()||name.length>120||typeof message!=='string'||!message.trim()||message.length>5000||!['support','sales'].includes(kind))return send(400,'{"error":"Please check your details"}');
 await mkdir(dataDir,{recursive:true,mode:0o700});
 const inquiry={id:randomUUID(),createdAt:new Date().toISOString(),kind,name,email,message,status:'new'};
 await appendFile(path.join(dataDir,'requests.jsonl'),JSON.stringify(inquiry)+'\n',{mode:0o600});
 try {
   if (!await reserveMailAttempt(dataDir,monthlyLimit)) {
     console.warn('Marketing inquiry saved with mail paused',inquiry.id);
     return send(202,'{"accepted":true,"delivery":"stored"}');
   }
   const mailId=await deliverInquiry(inquiry);
   console.info('Marketing inquiry accepted by mail provider',inquiry.id,mailId);
 } catch {
   console.error('Marketing inquiry mail unconfirmed',inquiry.id);
   return send(503,'{"error":"Unable to confirm email submission"}');
 }
 return send(202,'{"accepted":true}');
 }
 if(req.method!=='GET')return send(405,'{"error":"Method not allowed"}');
 if(/^\/(?:screenshots|illustrations)\/[a-z0-9-]+\.(png|webp)$/.test(url.pathname)){try{return send(200,await readFile(path.join(root,'public',url.pathname)),url.pathname.endsWith('.png')?'image/png':'image/webp')}catch{return send(404,'{"error":"Not found"}')}}
 if(/^\/(brand|social)\/[a-z0-9-]+\.png$/.test(url.pathname)){try{return send(200,await readFile(path.join(root,'public',url.pathname)),'image/png')}catch{return send(404,'{"error":"Not found"}')}}
 if(url.pathname==='/sitemap.xml')return send(200,await readFile(path.join(root,'public/sitemap.xml')),'application/xml');
 if(url.pathname==='/robots.txt')return send(200,await readFile(path.join(root,'public/robots.txt')),'text/plain');
 if(url.pathname==='/site.webmanifest')return send(200,await readFile(path.join(root,'public/site.webmanifest')),'application/manifest+json');
 if(url.pathname==='/brand/identitybox.svg')return send(200,await readFile(path.join(root,'public/brand/identitybox.svg')),'image/svg+xml');
 if(/^\/integrations\/[a-z0-9-]+$/.test(url.pathname)){try{return send(200,await readFile(path.join(root,'public',url.pathname+'.html')),'text/html; charset=utf-8')}catch(error){if(error.code==='ENOENT')return send(404,'{"error":"Not found"}');throw error}}
 const files={'/statement':'statement.html','/statement.css':'statement.css','/environments':'environments.html','/features/joiner-mover-leaver':'joiner-mover-leaver.html','/features/provisioning':'provisioning.html','/features/segregation-of-duties':'segregation-of-duties.html','/features/reporting':'reporting.html','/workflows':'workflows.html','/implementation':'implementation.html','/evaluation':'evaluation.html','/resources':'resources.html','/':'index.html','/ai':'ai.html','/chat-examples':'chat-examples.html','/mcp-apps':'mcp-apps.html','/updates':'updates.html','/platform':'platform.html','/architecture':'architecture.html','/integrations':'integrations.html','/security':'security.html','/solutions':'solutions.html','/features/identity-inventory':'identity-inventory.html','/features/access-requests':'access-requests.html','/features/access-reviews':'access-reviews.html','/features/roles-and-lifecycle':'roles-and-lifecycle.html','/contact':'contact.html','/privacy':'privacy.html','/terms':'terms.html','/style.css':'style.css','/home.css':'home.css','/app.js':'app.js'};
 const searchFiles={'/search-index.json':'application/json','/search-manifest.json':'application/json','/search-index.schema.json':'application/schema+json','/llms.txt':'text/plain; charset=utf-8','/site-search.mjs':'text/javascript; charset=utf-8'};
 if(searchFiles[url.pathname]) return send(200,await readFile(path.join(root,'public',url.pathname)),searchFiles[url.pathname]);
 const htmlPath=url.pathname.endsWith('.html') ? url.pathname.slice(1) : null;
 if(htmlPath && (/^integrations\/[a-z0-9-]+\.html$/.test(htmlPath) || Object.values(files).includes(htmlPath))) {try{return send(200,await readFile(path.join(root,'public',htmlPath)),'text/html; charset=utf-8')}catch(error){if(error.code==='ENOENT')return send(404,'{}');throw error}}
 const file=files[url.pathname];if(!file)return send(404,'{"error":"Not found"}');
 return send(200,await readFile(path.join(root,'public',file)),file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8');
 }catch{send(500,'{"error":"Unable to complete request"}')}
 });
}
if(process.argv[1]===fileURLToPath(import.meta.url)) createServer().listen(Number(process.env.PORT||3090),process.env.HOST || '0.0.0.0');
