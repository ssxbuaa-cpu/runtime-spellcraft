import {readdirSync,readFileSync,existsSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root=resolve(import.meta.dirname,'..');
const ignored=new Set(['.git','node_modules','dist','.npm-cache','.vite','.local','coverage']);
const files=[];
function walk(directory){
  for(const item of readdirSync(directory,{withFileTypes:true})){
    if(ignored.has(item.name)||item.name.startsWith('.env')&&item.name!=='.env.example')continue;
    const path=resolve(directory,item.name);
    if(item.isDirectory())walk(path);else files.push(path);
  }
}
walk(root);
const hashes=new Map(),errors=[];let links=0;
const tracked=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8',windowsHide:true}).split('\0').filter(Boolean);
for(const file of tracked)if(file.split('/').some(part=>part.startsWith('.env')&&part!=='.env.example'))errors.push(`Private environment file tracked by Git: ${file}`);
for(const path of files){
  const bytes=readFileSync(path),hash=createHash('sha256').update(bytes).digest('hex');
  const content=bytes.toString('utf8');
  // Report only a location, never the credential or a matching source line.
  if(/\bsk-[A-Za-z0-9_-]{24,}/.test(content))errors.push(`Possible API credential: ${relative(root,path)}`);
  if(path.endsWith('.env.example')&&[...content.matchAll(/^\s*\w*API_KEY\s*=([^\r\n]*)/gm)].some(match=>!['',"''",'""'].includes(match[1].trim())))errors.push(`Example API keys must be blank: ${relative(root,path)}`);
  const previous=hashes.get(hash);
  if(previous)errors.push(`Duplicate files: ${relative(root,previous)} = ${relative(root,path)}`);
  else hashes.set(hash,path);
  if(/\.(bak|old|orig)$|[\\/](?:backup|copy|v[123])[\\/]/i.test(path))errors.push(`Obsolete copy: ${relative(root,path)}`);
  if(!path.endsWith('.md')&&!path.endsWith('.html'))continue;
  const references=path.endsWith('.md')?[...content.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)]:[...content.matchAll(/(?:href|src|poster)=["']([^"']+)["']/g)];
  for(const match of references){
    const link=match[1].split(/[?#]/)[0];
    if(!link||/^\w+:/.test(link))continue;
    links++;
    const target=link.startsWith('/')?resolve(root,decodeURIComponent(link.slice(1))):resolve(dirname(path),decodeURIComponent(link));
    const publicAsset=link.startsWith('/')&&existsSync(resolve(root,'public',decodeURIComponent(link.slice(1))));
    if(!existsSync(target)&&!publicAsset)errors.push(`Broken link: ${relative(root,path)} -> ${link}`);
  }
}
if(errors.length){console.error(errors.join('\n'));process.exitCode=1;}
else console.log(`${files.length} first-party files: no duplicate files, obsolete copies or credential-shaped values; no private environment files tracked; ${links} local Markdown/HTML links valid.`);
