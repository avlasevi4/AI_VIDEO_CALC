// This is an allow-list, not a general CLI wrapper. Never execute a saved draft.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

export const home = resolve(import.meta.dirname,'../../AI_VIDEO_CALC_Dreamina');
export const canvasName = 'AI VIDEO CALC — тарифы';
const exe = join(process.env.LOCALAPPDATA || '', 'DreaminaCLI','dreamina-canvas.exe');
const allowed = new Set(['version','schema','auth status','auth account','model list','canvas ls','node find','node show','node create video','node edit video','node quote']);
export function read(file, fallback) {
  const path = join(home,file);
  return existsSync(path) ? JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')) : fallback;
}
export function write(file,data) {
  mkdirSync(home,{recursive:true});
  const path=join(home,file);
  writeFileSync(path+'.new',JSON.stringify(data,null,2));
  renameSync(path+'.new',path);
}
export async function cli(command,...args) {
  if(!allowed.has(command) || args.some(a=>/^--(run|yes|credit|profile|wait|submit)/.test(a))) throw Error('Недопустимая команда');
  if (command==='node edit video' && (!['seedance_2.6','seedance_2.6_flash'].includes(args[args.indexOf('--model')+1])
      || !String(args[args.indexOf('--title')+1]).startsWith('CALC 2.6 · '))) throw Error('Только черновики для проверки 2.6');
  let out;
  try {
    out=(await promisify(execFile)(existsSync(exe)?exe:'dreamina-canvas', [...command.split(' '),...args.map(String),'--profile','default','--format','json','--non-interactive'],{windowsHide:true,timeout:65000,maxBuffer:16000000})).stdout;
  } catch(e) {out=e.stdout; if(!out) throw Error(command+' · '+(e.killed?'тайм-аут':e.code||'нет связи')); }
  let r;
  try {r=JSON.parse(out)}catch{throw Error(command+' · неверный JSON')}
  if(!r.ok && !(command==='node quote' && r.partialData?.items?.length)) throw Error(command+' · '+(r.error?.code||'')+' '+(r.error?.message||'ошибка CLI').slice(0,160));
  return r.data||r.partialData;
}
export function schemaCheck(s) {
  const quote=s.subcommands.find(i=>i.name==='node')?.subcommands.find(i=>i.name==='quote');
  if(!quote?.successData.fields.find(f=>f.name==='items')?.fields.some(f=>f.name==='maxCredits'&&f.type==='integer')) throw Error('Схема node quote изменилась');
}
export async function account() {
  const status=await cli('auth status');
  if(!status.loggedIn || status.profile!=='default') throw Error('Требуется вход в Dreamina · default');
  const a=await cli('auth account');
  if(!a.userId || !a.vipLevel || a.isVip!==true) throw Error('Не подтверждён профиль или подписка');
  return {profile:status.profile,level:a.vipLevel, scope:createHash('sha256').update(JSON.stringify([status.profile,a.userId,status.environment,status.region,a.vipLevel])).digest('hex')};
}
export async function canvas(){
  let cursor;
  const found=[];
  do {
    const page=await cli('canvas ls','--limit',100,...(cursor?['--cursor',cursor]:[]));
    found.push(...page.items.filter(x=>x.name===canvasName));
    cursor=page.hasMore?page.nextCursor:null;
  }while(cursor);
  if(found.length!==1)throw Error('Нужен один личный холст «'+canvasName+'»');
  return found[0].projectId;
}
export const models={
  dreamina_happywan:'dreamina-happywan',dreamina_happywan_prime:'dreamina-happywan-prime',
  'seedance_2.6':'dreamina-seedance-26','seedance_2.6_flash':'dreamina-seedance-26-flash',
  'seedance_2.5':'dreamina-seedance-25','seedance_2.5_flash':'dreamina-seedance-25-flash',
  'seedance_2.5_draft':'dreamina-seedance-25-draft','seedance_2.0':'dreamina-seedance-20',
  'seedance_2.0_mini':'dreamina-seedance-20-mini','seedance_2.0_fast':'dreamina-seedance-20-fast'
};
export const scenarios={
  t2v:['t2v',[],'Текст'],
  frames:['first_last_frame',['first.png','last.png'],'Два кадра'],
  image:['m2v',['first.png'],'Omni · фото'],
  video5:['m2v',['neutral5.mp4'],'Omni · видео 5 с'],
  video10:['m2v',['neutral10.mp4'],'Omni · видео 10 с'],
  video15:['m2v',['neutral15.mp4'],'Omni · видео 15 с'],
  first:['first_last_frame',['first.png'],'Первый кадр']
};
// One private test draft per model and resolution for 2.6, reused across the grid.
export function slotTitle(t){
  return t.model.startsWith('seedance_2.6') ? 'CALC 2.6 · '+t.modelId+'-'+t.resolution+' · проверка ставок' : t.title;
}
export function batchBySlot(tasks){
  const groups=[];
  let group=[],slots=new Set();
  for(const t of tasks){
    const slot=slotTitle(t);
    if(group.length>=8 || slots.has(slot)){
      groups.push(group);group=[];slots=new Set();
    }
    slots.add(slot);group.push(t);
  }
  if(group.length)groups.push(group);
  return groups;
}
export function durationGrid(min,max){
  const points=[min];
  for(let t=(Math.floor(min/5)+1)*5;t<max;t+=5)points.push(t);
  if(max>min)points.push(max);
  return points;
}
export function plan(catalog){
  const tasks=[];
  for(const [model,modelId] of Object.entries(models)){
    const item=catalog.find(t=>t.model===model && t.type==='video');
    if(!item)continue;
    for(const [kind,[mode,files,label]] of Object.entries(scenarios)){
      const spec=item.modes.find(m=>m.name===mode && m.references.min<=files.length && m.references.max>=files.length && (!files.length||m.references.types.some(t=>t.mediaType===(kind.startsWith('video')?'video':'image')&&t.max>=files.length)));
      if(!spec)continue;
      const flag=n=>spec.flags.find(f=>f.flag==='--'+n);
      const dur=flag('duration');
      if(!flag('ratio')?.values.includes('16:9')||dur?.step!==1||!Number.isInteger(dur.min)||!Number.isInteger(dur.max)||dur.max>120||dur.min<1||dur.min>dur.max||flag('count')?.min!==1)continue;
      for(const resolution of flag('resolution').values){
        if(!/^(480p|720p|1080p|4k)$/i.test(resolution))continue;
        const points=durationGrid(dur.min,dur.max);
        for(const [index,duration] of points.entries()){
          const res=resolution.toLowerCase();
          const title='CALC · '+item.displayName+' · '+kind+' · '+resolution+' · '+duration+'s';
          tasks.push({title,model,modelId,name:item.displayName.replace(/^Dreamina /,''),mode,kind,resolution,ratio:'16:9',count:1,duration,inputSeconds:kind.startsWith('video')?Number(kind.slice(5)):0,files,label:label+' · '+res,variantId:'cli-'+kind+'-'+res,min:dur.min,max:dur.max,index});
        }
      }
    }
  }
  return tasks.sort((a,b)=>Number(!a.model.includes('happywan'))-Number(!b.model.includes('happywan'))||a.index-b.index);
}
export const prompt='A blue cube rotates on a neutral background.';
export function matches(node,t,refs){
  const g=node?.generation;
  return node?.type==='video' && node.status==='empty' && node.title===t.title && g?.model===t.model && g.mode===t.mode && g.resolution===t.resolution && g.ratio===t.ratio && g.durationSeconds===t.duration && g.outputCount===t.count && g.prompt===prompt && g.references?.length===t.files.length && t.files.every((f,i)=>g.references[i].kind==='resource'&&g.references[i].id===refs[f]&&g.references[i].type===(f.endsWith('.png')?'image':'video'));
}
export function credits(item) {
  return item && !item.error && !item.generationDiff?.length && !item.diagnostics?.length && Number.isSafeInteger(item.maxCredits) && item.maxCredits>=0 ? item.maxCredits : null;
}
