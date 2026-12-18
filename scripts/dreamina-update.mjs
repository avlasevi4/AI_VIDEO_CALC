import {home,cli,read,write,schemaCheck,account,canvas,plan,matches,prompt,credits,models,slotTitle,batchBySlot} from './dreamina-core.mjs';
import {existsSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {publish} from './dreamina-build.mjs';
const now=()=>new Date().toISOString();
const started=now();
const lock=join(home,'updating.lock');
mkdirSync(home,{recursive:true});
if(existsSync(lock)){
  try{process.kill(Number(read('updating.lock')),0);console.log('Проверка уже выполняется');process.exit(0)}catch(e){if(e.code!=='ESRCH')throw e;unlinkSync(lock)}
}
writeFileSync(lock,String(process.pid),{flag:'wx'});
const report={started,source:'dreamina-canvas node quote · data.items[].maxCredits',changes:[],failed:[],checked:0};
async function update(){
  report.version=(await cli('version')).version;
  schemaCheck(await cli('schema'));
  const identity=await account();
  const binding=read('binding.json');
  if(binding&&binding.scope!==identity.scope)throw Error('Сменился аккаунт или уровень подписки. Нужна повторная привязка.');
  const projectId=await canvas();
  if(!binding||binding.projectId!==projectId)throw Error('Не совпадает привязка личного холста');
  const refs=read('refs.json');
  const catalog=(await cli('model list','--type','video')).items;
  if(!catalog?.length) throw Error('Каталог пуст');
  const tasks=plan(catalog);
  if(!tasks.length)throw Error('Нет совпадений в каталоге');
  const previous=read('snapshot.json',{points:{}});
  if(previous.scope&&previous.scope!==identity.scope)throw Error('Снимок другого профиля');
  // An explicit continuation can fill gaps from this check. Scheduled runs always re-quote.
  const last=read('report.json',{});
  const firstStarted=last.continuedFrom||last.started;
  const resume=process.argv.includes('--complete') && !last.error && previous.checked &&
    last.version===report.version && previous.source===report.source &&
    last.started<=previous.checked && previous.checked<=last.finished &&
    Date.parse(started)-Date.parse(firstStarted)<3600000 && started>=last.finished;
  const excluded=new Set((last.failed||[]).map(f=>f.title));
  const points={...previous.points};
  const active=new Set(tasks.map(t=>t.title));
  for(const old of Object.values(points)){
    if(!active.has(old.title))report.failed.push({title:old.title,price:null,reason:'Режим отсутствует в новом каталоге',retained:old.units});
  }
  const known=new Map();
  const slotNames=new Set(tasks.map(slotTitle));
  const owned=new Map(Object.values(previous.points).filter(p=>p.nodeId && p.model?.startsWith('seedance_2.6'))
    .map(p=>[slotTitle(p),p.nodeId]));
  for(let offset=0;offset<=1000;offset+=50){
    const page=await cli('node find','--project-id',projectId,'--type','video','--offset',offset,'--limit',50);
    for(const n of page.items){
      if(known.has(n.title) && slotNames.has(n.title)) throw Error('Дублируется черновик '+n.title);
      known.set(n.title,n.nodeId);
    }
    if(!page.hasMore)break;
    if(offset===1000)throw Error('Холст переполнен');
  }
  report.profile=identity.profile;
  report.total=tasks.length;
  let pending=tasks.filter(t=>{
    const p=points[t.title];
    if(!resume||!p||excluded.has(t.title)||p.checked<firstStarted||!p.checked||p.checked>last.finished||
      !Number.isSafeInteger(p.units)||p.units<0||!p.nodeId||known.get(slotTitle(t))!==p.nodeId||
      Object.keys(t).some(k=>k!=='index'&&JSON.stringify(t[k])!==JSON.stringify(p[k])))return true;
    return false;
  });
  if(!pending.length)pending=tasks;
  report.reused=tasks.length-pending.length;
  if(report.reused){
    report.continuedFrom=firstStarted;
    report.changes=last.changes.filter(x=>active.has(x.title));
    report.checked=report.reused;
    console.log('Уже проверено',report.reused,'· осталось',pending.length);
  }
  report.unmapped=catalog.filter(t=>!models[t.model]).map(t=>t.model);
  report.missing=Object.keys(models).filter(id=>!tasks.some(t=>t.model===id));
  const failures=new Set();
  function fail(t,reason){
    if(failures.has(t.title))return;
    failures.add(t.title);
    report.failed.push({title:t.title,price:null,reason,retained:points[t.title]?.units??null});
  }
  const ids=nodes=>nodes.flatMap(n=>['--node-id',n.nodeId]);
  let bad=0, nextPos=known.size;
  let processed=0;
  for(const group of batchBySlot(pending)){
    processed+=group.length;
    const ready=[];
    const existing=group.filter(t=>slotTitle(t)===t.title&&known.has(t.title)).map(t=>({t,nodeId:known.get(t.title)}));
    try{
      if(existing.length){
        const {nodes}=await cli('node show','--project-id',projectId,...ids(existing));
        for(const entry of existing){
          const n=nodes.find(x=>x.node?.nodeId===entry.nodeId)?.node;
          if(matches(n,entry.t,refs))ready.push(entry);
          else fail(entry.t,'Параметры черновика изменены');
        }
      }
    }catch(e){for(const {t} of existing)fail(t,e.message)}
    const missing=group.filter(t=>slotTitle(t)!==t.title||!known.has(t.title));
    for(let k=0;k<missing.length;k+=3){
      await Promise.all(missing.slice(k,k+3).map(async t=>{
        try{
          const title=slotTitle(t);
          const id=known.get(title);
          if(!id && (points[t.title]?.nodeId || owned.has(title)))throw Error('Сохранённый черновик не найден. Проверьте холст.');
          if(t.files.some(f=>!refs[f]))throw Error('Нет тестового референса');
          if(id){
            if(owned.get(title)!==id)throw Error('Черновик не привязан к этой проверке');
            const view=await cli('node show','--project-id',projectId,'--node-id',id);
            const draft=view.nodes[0]?.node;
            if(draft?.nodeId!==id || draft.title!==title || draft.status!=='empty' || draft.generation?.prompt!==prompt ||
              draft.generation.model!==t.model || draft.generation.resolution!==t.resolution ||
              draft.generation.references?.some(r=>!Object.values(refs).includes(r.id)))throw Error('Изменён тестовый черновик');
          }
          const pos=nextPos;
          if(!id)nextPos++;
          const placement=id?['--node-id',id]:['--x',800+pos%12*680,'--y',Math.floor(pos/12)*500];
          const {node}=await cli(id?'node edit video':'node create video','--project-id',projectId,'--title',title,...placement,'--mode',t.mode,'--prompt',prompt,'--model',t.model,'--ratio',t.ratio,'--resolution',t.resolution,'--duration',t.duration,'--count',1,...t.files.flatMap(f=>['--ref','res:'+refs[f]]));
          if(!matches(node,{...t,title},refs) || (id && id!==node.nodeId))throw Error('CLI изменил параметры');
          if(title!==t.title){
            known.set(title,node.nodeId);
            owned.set(title,node.nodeId);
          }
          ready.push({t,nodeId:node.nodeId});
        }catch(e){fail(t,e.message)}
      }));
    }
    const before=report.checked;
    if(ready.length)try{
      const data=await cli('node quote','--project-id',projectId,...ids(ready));
      for(const {t,nodeId} of ready){
        let found=data.items.filter(x=>x.nodeId===nodeId);
        if(found.length===1 && found[0].error){
          try{
            const retry=await cli('node quote','--project-id',projectId,'--node-id',nodeId);
            found=retry.items.filter(x=>x.nodeId===nodeId);
          }catch(e){fail(t,e.message);continue}
        }
        const item=found.length===1?found[0]:null;
        const units=credits(item);
        if(units===null){fail(t,'Цена неизвестна · '+(item?.error?.code||'нет точного maxCredits'));continue}
        const old=points[t.title]?.units;
        if(old!==units)report.changes.push({title:t.title,from:old??null,to:units});
        points[t.title]={...t,nodeId,units,checked:now(),version:report.version};
        report.checked++;
      }
    }catch(e){for(const {t}of ready)fail(t,e.message)}
    bad=before===report.checked?bad+1:0;
    write('progress.json',{started,total:tasks.length,checked:report.checked,failed:report.failed,points});
    console.log(report.reused+processed,'/',tasks.length,'·',report.checked,'OK ·',report.failed.length,'ошибок');
    if(bad>=2){for(const t of pending.slice(processed))fail(t,'Пауза после двух неудачных пакетов');break}
  }
  if(report.checked===report.reused)throw Error('Нет новых подтверждённых оценок');
  if((await account()).scope!==identity.scope)throw Error('Профиль сменился во время проверки');
  const snapshot={...identity,source:report.source,checked:now(),points};
  write('catalog.json',catalog);
  if(previous.checked)write(report.reused?'before-continuation.json':'previous.json',previous);
  write('snapshot.json',snapshot);
}
try {await update()}catch(e){report.error=e.message; console.error(report.error);process.exitCode=1}
finally{
  report.finished=now();
  try {
    write('report.json',report);
    if(!report.error)publish();
  }catch(e){report.error=e.message; process.exitCode=1; write('report.json',report)}
  finally{
    unlinkSync(lock);
    write('history-'+started.replace(/[:.]/g,'-')+'.json',report);
  }
}
