import {readdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export function validateRelease(item, label='release') {
 const date=typeof item.date==='string' ? new Date(item.date+'T00:00:00Z') : new Date(NaN);
 if(!/^[a-z0-9-]+$/.test(item.id)||!/^\d{4}-\d{2}-\d{2}$/.test(item.date)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==item.date||typeof item.title!=='string'||!item.title.trim()||typeof item.summary!=='string'||!item.summary.trim())throw Error('Invalid release: '+label);
 const prefix=item.date.replaceAll('-','.');
 if(typeof item.version!=='string'||!item.version.startsWith(prefix+'.')||!new RegExp('^'+prefix.replaceAll('.','\\.')+'\\.[1-9][0-9]*$').test(item.version))throw Error('Expected version YYYY.MM.DD.N matching release date: '+label);
 if(item.image && (!/^\/screenshots\/[a-z0-9-]+\.(png|webp)$/.test(item.image)||typeof item.imageAlt!=='string'||!item.imageAlt.trim()))throw Error('Screenshot requires a safe path and descriptive alt text: '+label);
 return item;
}
export async function publishUpdates(base=new URL('../',import.meta.url)) {
 const items=JSON.parse(await readFile(new URL('content/updates.json',base),'utf8'));
 const ids=new Set();
 for(const file of (await readdir(new URL('releases/',base))).filter(f=>f.endsWith('.json')).sort()){
  const item=validateRelease(JSON.parse(await readFile(new URL('releases/'+file,base),'utf8')),file);
  if(ids.has(item.id))throw Error('Duplicate release id: '+item.id);ids.add(item.id);
  const index=items.findIndex(v=>v.id===item.id);if(index>=0)items[index]=item;else items.push(item);
 }
 const versions=new Set();
 for(const item of items){
  validateRelease(item,item.id);
  if(versions.has(item.version))throw Error('Duplicate release version: '+item.version);
  versions.add(item.version);
 }
 items.sort((a,b)=>b.date.localeCompare(a.date)||Number(b.version.split('.').at(-1))-Number(a.version.split('.').at(-1))||a.id.localeCompare(b.id));
 await writeFile(new URL('content/updates.json',base),JSON.stringify(items,null,2)+'\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url))await publishUpdates();
