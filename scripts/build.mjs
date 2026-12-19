import {cp,mkdir,rm,writeFile,readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {setDefaultResultOrder} from 'node:dns';
import {loadConfig} from './config.mjs';
import {buildClient} from './client-build.mjs';
setDefaultResultOrder('ipv4first');
const runtime=await loadConfig();
const apiUrl=(runtime.PUBLIC_API_URL||'').replace(/\/$/,'');
if(process.env.GITHUB_ACTIONS==='true'&&!apiUrl)throw new Error('Set the PUBLIC_API_URL repository variable before publishing.');
const browserConfig={apiUrl,supabaseUrl:'',supabaseKey:'',turnstileSiteKey:'0x4AAAAAAFqm15jtYVtkHupb',googleClientId:(runtime.PUBLIC_GOOGLE_CLIENT_ID||'462476627483-qkdvech3gob7e8ljp9s3qkvkd12f6htm.apps.googleusercontent.com').trim()};
if(apiUrl){
  const endpoint=new URL(apiUrl);
  if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password)throw new Error('PUBLIC_API_URL must be a public HTTPS URL.');
  const response=await fetch(apiUrl+'/api/config',{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error('Could not load the public backend settings.');
  const settings=await response.json();
  if(typeof settings.supabaseUrl!=='string'||!settings.supabaseUrl.startsWith('https://')||typeof settings.supabaseKey!=='string'||!settings.supabaseKey)throw new Error('The backend public settings are incomplete.');
  if(settings.supabaseKey.startsWith('sb_secret_'))throw new Error('A server secret must never be included in the frontend.');
  if(settings.supabaseKey.startsWith('eyJ')){
    let claims;try{claims=JSON.parse(Buffer.from(settings.supabaseKey.split('.')[1],'base64url').toString());}catch{throw new Error('Invalid public Supabase key.');}
    if(claims.role!=='anon')throw new Error('Only a public anonymous Supabase key may be included in the frontend.');
  }else if(!settings.supabaseKey.startsWith('sb_publishable_'))throw new Error('Use a Supabase publishable key.');
  Object.assign(browserConfig,{supabaseUrl:settings.supabaseUrl,supabaseKey:settings.supabaseKey,...(settings.googleClientId?{googleClientId:settings.googleClientId}:{})});
}
const output=resolve('dist');
await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
await cp(resolve('public'),output,{recursive:true});
await buildClient(output);
await writeFile(resolve(output,'config.js'),`window.GATHER_CONFIG = ${JSON.stringify(browserConfig,null,2)};\n`);
async function filesIn(directory,prefix=''){
  const files=[];
  for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const name=prefix+entry.name,path=resolve(directory,entry.name);
    if(entry.isDirectory())files.push(...await filesIn(path,name+'/'));
    else if(entry.isFile())files.push(name);
  }
  return files;
}
const files=await filesIn(output),digest=createHash('sha256');
for(const name of files)digest.update(name).update(await readFile(resolve(output,name)));
const revision=digest.digest('hex').slice(0,16);
const indexHtml=(await readFile(resolve(output,'index.html'),'utf8'))
  .replace(/((?:src|href)="\.?\/[^"?]+\.(?:js|css))"/g,'$1?v='+revision+'"')
  .replace('</head>',`  <meta name="gather-release" content="${revision}">\n</head>`);
await writeFile(resolve(output,'index.html'),indexHtml);
// Keep public image aliases at root; JS/CSS are bundled and minified above.
const legacy=JSON.parse(await readFile('scripts/legacy-assets.json','utf8'));
for(const [previous,current]of Object.entries(legacy)){
  if(previous.endsWith('.js')||previous.endsWith('.css'))continue;
  await cp(resolve(output,current),resolve(output,previous));
}
await writeFile(resolve(output,'.nojekyll'),'');
console.log('Built dist/ for GitHub Pages.');
