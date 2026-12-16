import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {read,account} from './dreamina-core.mjs';

const root=resolve(import.meta.dirname,'..');
const host='127.0.0.1:8416';
const types={'.html':'text/html; charset=utf-8','.webmanifest':'application/manifest+json','.json':'application/json','.png':'image/png','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.ico':'image/x-icon'};
async function localData(){
  const stamp=read('report.json',{});
  const binding=read('binding.json');
  if(!binding)throw Error('Нет привязки CLI');
  let current;
  try {current=await account()} catch {
    throw Error('Профиль Dreamina не подтверждён. Снимок сохранён на диске. '+(stamp.error||'Проверьте сеть и вход в CLI.'));
  }
  if(current.scope!==binding.scope)throw Error('Изменился профиль Dreamina');
  const data=read('pricing.dreamina.json');
  if(!data||data.scope!==binding.scope)throw Error('Снимок ещё не готов для этого профиля');
  delete data.scope;
  return {...data,warning:stamp.error||'',lastAttempt:stamp.finished};
}
createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  const error=code=>{res.writeHead(code);res.end()};
  if(req.headers.host!==host||req.method!=='GET')return error(403);
  const path=req.url.split('?')[0];
  if(path==='/data/pricing.dreamina.local.json'){
    if(req.headers['x-calc-local']!=='1'||req.headers['sec-fetch-site']==='cross-site')return error(403);
    res.setHeader('Content-Type','application/json');
    try{res.end(JSON.stringify(await localData()))}catch(e){res.end(JSON.stringify({warning:e.message}))}
    return;
  }
  const file=path==='/'?'index.html':path.slice(1);
  if(!/^(index\.html|manifest\.webmanifest|sw\.js|data\/pricing\.json|(?:css|js|icons|vendor)\/[\w.-]+)$/.test(file)||!Object.hasOwn(types,extname(file)))return error(404);
  try{
    res.setHeader('Content-Type',types[extname(file)]);
    res.end(await readFile(resolve(root,file)));
  }catch{error(404)}
}).listen(8416,'127.0.0.1',()=>console.log('AI VIDEO CALC · http://'+host+'/'));
