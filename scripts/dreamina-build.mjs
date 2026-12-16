import {read,write,plan,models,durationGrid} from './dreamina-core.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {home} from './dreamina-core.mjs';

export const base=JSON.parse(readFileSync(new URL('../data/pricing.json',import.meta.url)));
export function legacy(t){
  const res=t.resolution.toLowerCase();
  if(t.model==='seedance_2.5_flash'){
    if(t.kind==='video15')return 'omni-reference-video-'+res;
    if(t.kind==='frames')return 'keyframes-'+res;
  }
  if(t.model==='seedance_2.5'&&t.kind==='frames')return res;
  if(t.model.startsWith('seedance_2.0')&&t.kind==='t2v')return res;
  return null;
}
export function compile(catalog,snapshot,report,scope){
  if(!scope||snapshot.scope!==scope)throw Error('Снимок не соответствует профилю');
  const tasks=plan(catalog);
  const failed=new Set(report.failed.map(e=>e.title));
  const groups=new Map();
  const changes=[];
  for(const t of tasks){
    const key=t.modelId+'::'+t.variantId;
    if(!groups.has(key))groups.set(key,{t,values:{},dates:{},failed:[]});
    const group=groups.get(key);
    const pt=snapshot.points[t.title];
    if(failed.has(t.title))group.failed.push(t.duration);
    if(!pt||!Number.isSafeInteger(pt.units)||pt.units<0||!pt.checked||
      ['model','mode','kind','ratio','resolution','duration','count','inputSeconds','variantId','modelId'].some(k=>pt[k]!==t[k])||
      JSON.stringify(t.files)!==JSON.stringify(pt.files)) continue;
    group.values[t.duration]=pt.units;
    group.dates[t.duration]=pt.checked;
  }
  const output=[];
  for(const {t,values,dates,failed:missed} of groups.values()){
    const confirmedDurations=Object.keys(values).map(Number);
    const billing={type:confirmedDurations.length>1?'duration_curve':confirmedDurations.length?'duration_table':'manual_required',
      durationRange:{min:t.min,max:t.max,step:1},unitsByDuration:values,confirmedDurations,quoteDates:dates,failedDurations:missed,
      roundDigits:1,cli:true};
    const variant={id:t.variantId,label:t.label,resolution:t.resolution.toLowerCase(),audio:'—',billing,
      status:confirmedDurations.length?'verified':'unverified',mode:t.mode,inputSeconds:t.inputSeconds};
    let model=output.find(m=>m.id===t.modelId);
    if(!model){model={provider:'dreamina',id:t.modelId,name:t.name,status:'unverified',variants:[]};output.push(model)}
    model.variants.push(variant);
    const old=base.models.find(m=>m.provider==='dreamina'&&m.id===t.modelId)?.variants.find(v=>v.id===legacy(t));
    if(old){
      variant.alias=old.id;
      for(const d of confirmedDurations){
        const prev=old.billing.unitsByDuration?.[d]??(old.billing.unitsPerSecond*d);
        if(Number.isFinite(prev)&&d>=old.billing.durationRange.min&&prev!==values[d])changes.push({model:t.name,variant:t.label,duration:d,old:prev,units:values[d]});
      }
    }
  }
  return {schemaVersion:2,scope,source:snapshot.source,profile:snapshot.profile,checked:snapshot.checked,
    models:output,changes,lastCheck:report.finished,failed:report.failed,missing:report.missing||[],count:report.checked,total:tasks.length,
    changed:report.changes.filter(x=>x.from!==null),unmapped:report.unmapped||[]};
}
// Compare like with like. Do not mix input lengths, failed quotes or account scopes.
export function analyzeGrid(result, previous){
  const analysis={complete:0,incomplete:0,proportional:0,offset:0,nonlinear:[],
    compared:0,comparedInputs:0,differences:[],summaries:[],referenceRates:[]};
  const prior=new Map();
  if(previous?.scope && previous.scope===result.scope){
    for(const p of Object.values(previous.points)){
      if(!Number.isSafeInteger(p.units)||p.units<0||p.ratio!=='16:9'||p.count!==1)continue;
      const key=[p.modelId,p.variantId,p.mode,p.inputSeconds].join('/');
      if(!prior.has(key))prior.set(key,new Map());
      prior.get(key).set(p.duration,p.units);
    }
  }
  for(const m of result.models)for(const v of m.variants){
    const b=v.billing, {min,max}=b.durationRange;
    const durations=durationGrid(min,max);
    const values=b.unitsByDuration;
    const valid=d=>b.confirmedDurations.includes(d)&&!b.failedDurations.includes(d);
    let priorSeries=prior.get([m.id,v.id,v.mode,v.inputSeconds].join('/'));
    const interpolatedInput=!priorSeries&&v.inputSeconds===10;
    if(interpolatedInput){
      const byInput=s=>prior.get([m.id,'cli-video'+s+'-'+v.resolution,v.mode,s].join('/'));
      const low=byInput(5),high=byInput(15);
      if(low&&high)priorSeries=new Map([...low].filter(([d,u])=>u>0&&high.get(d)>0)
        .map(([d,u])=>[d,(u+high.get(d))/2]));
    }
    if(priorSeries){
      const old=[...priorSeries.keys()].sort((a,b)=>a-b);
      for(const d of durations){
        if(!valid(d)||(!interpolatedInput&&priorSeries.has(d)))continue;
        const l=old.findLast(x=>x<=d), h=old.find(x=>x>=d);
        if(l===undefined||h===undefined||old.length<2||old.some(x=>!priorSeries.get(x)))continue;
        const estimate=l===h?priorSeries.get(d):Math.round(10*(priorSeries.get(l)+(d-l)*(priorSeries.get(h)-priorSeries.get(l))/(h-l)))/10;
        analysis.compared++;
        if(interpolatedInput)analysis.comparedInputs++;
        if(estimate!==values[d])analysis.differences.push([m.name,v.label,d,estimate,values[d]]);
      }
    }
    if(durations.length<3||!durations.every(valid)){analysis.incomplete++;continue}
    analysis.complete++;
    const slope=(values[max]-values[min])/(max-min);
    const bends=durations.filter(d=>(values[d]-values[min])*(max-min)!==(d-min)*(values[max]-values[min]));
    if(bends.length)analysis.nonlinear.push([m.name,v.label,bends.join(', ')]);
    else if(values[min]*max===values[max]*min)analysis.proportional++;
    else analysis.offset++;
    const delta=durations.slice(1).map((d,i)=>(values[d]-values[durations[i]])/(d-durations[i]));
    analysis.summaries.push([m.name,v.label,
      bends.length?'меняется':Number(slope.toFixed(3)),
      bends.length?'—':Number((values[min]-min*slope).toFixed(3)),
      Number((values[min]/min).toFixed(2)),Number((values[max]/max).toFixed(2)),
      bends.length?delta.map(x=>Number(x.toFixed(3))).join(' → '):'—']);
  }
  for(const m of result.models){
    for(const text of m.variants.filter(v=>v.id.startsWith('cli-t2v-'))){
      const rows=m.variants.filter(v=>v.resolution===text.resolution);
      const videos=rows.filter(v=>v.inputSeconds);
      if(videos.length!==3||!rows.every(v=>v.billing.failedDurations.length===0 &&
        durationGrid(v.billing.durationRange.min,v.billing.durationRange.max).every(d=>v.billing.confirmedDurations.includes(d))))continue;
      const perSecond=v=>Object.entries(v.billing.unitsByDuration).map(([d,u])=>u/(Number(d)+v.inputSeconds));
      const without=new Set(rows.filter(v=>!v.inputSeconds).flatMap(perSecond));
      const withVideo=new Set(videos.flatMap(perSecond));
      if(without.size===1&&withVideo.size===1)analysis.referenceRates.push([m.name,text.resolution,...without,...withVideo]);
    }
  }
  return analysis;
}
function flag(m,name){
  const f=m.flags.find(f=>f.flag==='--'+name);
  if(!f)return '—';
  return f.values?.join(', ')||[f.min,f.max].join('–')+(f.step>1?' шаг '+f.step:'');
}
export function publish(){
  const catalog=read('catalog.json'), snapshot=read('snapshot.json'), report=read('report.json');
  const result=compile(catalog,snapshot,report,read('binding.json').scope);
  const grid=analyzeGrid(result,read('previous.json'));
  result.grid={complete:grid.complete,incomplete:grid.incomplete,nonlinear:grid.nonlinear,
    compared:grid.compared,differences:grid.differences,comparedInputs:grid.comparedInputs};
  const prior=read('pricing.dreamina.json');
  if(prior?.scope===result.scope){
    for(const old of prior.models){
      let model=result.models.find(m=>m.id===old.id);
      if(!model){model={...old,variants:[]};result.models.push(model)}
      for(const v of old.variants){
        if(!model.variants.some(x=>x.id===v.id)){
          v.billing.failedDurations=v.billing.confirmedDurations;
          v.label=v.label.replace(/ · архив$/,'')+' · архив';
          delete v.alias;
          model.variants.push(v);
        }
      }
    }
  }
  const lines=['# Dreamina · тарифы AI VIDEO CALC', '', 'Проверка '+report.finished+' · CLI '+report.version+' · профиль '+snapshot.profile,
    '',report.checked+' из '+report.total+' точек · 16:9 · один результат. Оценка maxCredits относится к условиям профиля на момент проверки. Списаний нет.',
    '','## Как меняется цена с длительностью','',
    'Проверены минимальная и максимальная длительности и все кратные 5 секундам внутри диапазона. Для каждой серии длина исходника неизменна. В анализ входят только серии со всеми свежими оценками.',
    '', 'Полных серий — '+grid.complete+'. Неполных или с менее чем тремя точками — '+grid.incomplete+'.',
    '', '- Цена пропорциональна длительности результата в '+grid.proportional+' сериях.',
    '- В '+grid.offset+' сериях прибавка за секунду одинакова, но есть постоянная часть цены.',
    '- В '+grid.nonlinear.length+' сериях прибавка за секунду меняется.',
    ...grid.nonlinear.map(([m,v,ds])=>'- '+m+' · '+v+' · отклонения от прямой между крайними точками на '+ds+' с.'),
    '', 'Новых оценок, которые можно сравнить с прежним расчётом, — '+grid.compared+'. Из них с расчётным временем исходника — '+grid.comparedInputs+'. Расхождений — '+grid.differences.length+'.',
    ...(grid.differences.length?['','Модель | Режим | Секунды | Прежний расчёт | CLI','---|---|---:|---:|---:',...grid.differences.map(r=>r.join(' | '))]:[]),
    '', '## Как влияет видеореференс','',
    'Без видео кредиты делим на длительность результата. С видео делим на сумму длительностей исходника и результата. В таблицу входят только случаи, где ставка совпала во всех проверенных точках своего столбца. Жирным отмечены отличия между столбцами.',
    '', 'Модель | Разрешение | Без видео, кредитов/с | С видео, кредитов/с','---|---|---:|---:',
    ...grid.referenceRates.map(([model,res,a,b])=>[model,res,a,a===b?b:'**'+b+'**'].join(' | ')),
    '','## Сравнение с базой в кредитах','','Модель | Режим | Секунды | База | CLI','---|---|---:|---:|---:',
    ...result.changes.map(c=>[c.model,c.variant,c.duration,c.old,c.units].join(' | ')),
    '','## Изменения с предыдущей проверки','',...result.changed.map(c=>'- '+c.title+' · '+c.from+' → '+c.to),
    ...(result.changed.length?[]:['Нет изменений либо это первая проверка.']),
    '','## Контрольные точки','',
    'Длительность слева от знака равенства, оценка в кредитах справа. Промежуточные значения в приложении расчётные. Длина видеовхода указана в названии режима.',
    '','Модель | Режим | Секунды = кредиты','---|---|---',
    ...result.models.flatMap(m=>m.variants.map(v=>[m.name,v.label,Object.entries(v.billing.unitsByDuration).map(p=>p.join(' = ')).join(' · ')||'цена неизвестна'].join(' | '))),
    '','## Расход кредитов за секунду','',
    'Прибавка показывает, сколько стоит ещё одна секунда результата. Средняя цена равна общей сумме, делённой на длительность результата. Постоянная часть вычислена по точкам и не означает отдельную комиссию. Эти наблюдения действуют только на проверенных длительностях.',
    '','Модель | Режим | Прибавка за с | Постоянная часть | Средняя на минимуме | Средняя на максимуме | Прибавки по интервалам при переменной ставке','---|---|---:|---:|---:|---:|---',
    ...grid.summaries.map(row=>row.join(' | ')),
    '','## Непроверенные условия','',
    'Повышение Draft, постобработка и Dreamina Plus не проверены. Отдельная безопасная оценка для повышения Draft в этой схеме отсутствует. Для исходников 6–9 и 11–14 с доступна только интерполяция. Для других длин, нескольких референсов Omni, звука, других пропорций и количества результатов цена неизвестна. Тестовые изображения и видео 1280×720. Один или два кадра, для Omni одно фото либо одно видео 5, 10 или 15 с.',
    ...result.failed.map(f=>'- '+f.title+' · цена неизвестна · '+f.reason+' · прежняя оценка '+(f.retained??'—')),
    ...result.missing.map(id=>'- Нет в текущей выборке · '+id),
    '','## Все режимы каталога','',
    'Модель и ID | Позиция калькулятора | Режим | Разрешение | Секунды | Результаты | Референсы | Пропорции','---|---|---|---|---|---|---|---',
    ...catalog.flatMap(t=>t.modes.map(m=>[t.displayName+' ('+t.model+')',models[t.model]||'цена неизвестна',m.name,flag(m,'resolution'),flag(m,'duration'),flag(m,'count'),JSON.stringify(m.references),flag(m,'ratio')].join(' | ')))];
  writeFileSync(join(home,'Тарифы Dreamina.md'),lines.join('\n'));
  write('pricing.dreamina.json',result);
  return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)publish();
