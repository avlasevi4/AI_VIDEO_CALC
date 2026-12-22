(function () {
  'use strict';
  window.AIVideoWorkspace = function createWorkspace(api) {
    const {esc, money, num, calc, unitMoney} = api;
    const $ = id=>document.getElementById(id);
    const all = selector=>[...document.querySelectorAll(selector)];
    const on = (id,handler,kind='click')=>$(id).addEventListener(kind,handler);
    const press = (label,key,id,active,extra='')=>'<button type="button" data-'+key+'="'+esc(id)+'" aria-pressed="'+Boolean(active)+'" '+extra+'>'+esc(label)+'</button>';
    const option = (label,id,active)=>'<option value="'+esc(id)+'" '+(active?'selected':'')+'>'+esc(label)+'</option>';
    const update = (node,html)=>{ if(node._html!==html){node.innerHTML=html;node._html=html;} };
    const up = ()=>window.scrollTo(0,0);
    const providerName = id=>api.data().providers[id]?.name || id;
    const sum = a=>a.reduce((x,y)=>x+y,0);
    const hasVideo = v=>Boolean(v.inputSeconds || v.catalog?.matchInput);
    const currentInputs = {calc:[],actual:[]};
    let projectKey='', stage='actual', filter='all', page='catalog', service='kling', expanded='', catalogChoice='';
    let undoTimer, pendingTransfer;
    const names = {calc:'variantSelect',actual:'actualVariant'};
    const formattedUnit = id=>id==='syntex' || api.data().providers[id]?.custom ? 'ток.' : 'кр.';
    const current = side=>api.selection(side);
    function inputs(side,v) {
      if (!v?.inputSeconds) return [];
      const list=currentInputs[side];
      return sum(list)===v.inputSeconds && list.length <= (v.catalog?.maxRefs || 1) ? list : [v.inputSeconds];
    }
    function checkInputs(list,variant) {
      if(!variant)return [];
      return Array.isArray(list) && list.length && list.every(x=>Number.isInteger(x)&&x>0) &&
        list.length<=(variant.catalog?.maxRefs || 1) && sum(list)===variant.inputSeconds ? [...list] : [];
    }
    function sameMode(model,v) {
      return model.variants.filter(x=>x.catalog && x.mode===v.mode && x.catalog.promo===v.catalog.promo);
    }
    function selectVariant(side, variant, refs) {
      if (!variant) return;
      if (refs) currentInputs[side]=checkInputs(refs,variant);
      const select=$(names[side]);
      select.value=variant.id;
      if (select.value) select.dispatchEvent(new Event('change'));
    }
    function controls(side,model,v) {
      if (!v || !model) return;
      const holder=$(side+'Choices'), select=$(names[side]);
      const field=select.parentElement;
      const durationLabel=document.querySelector('label[for="'+(side==='calc'?'durationRange':'actualDurationRange')+'"]');
      if(durationLabel) durationLabel.textContent=api.durationLabel(v);
      const custom=Boolean(v.catalog && !v.catalog.flat);
      field.classList.toggle('split-choice',custom);
      select.hidden=custom;
      field.querySelector('label').hidden=custom;
      $(side+'RefField').hidden=custom;
      if(side==='actual') {
        $('actualProvider').parentElement.hidden=true;
        update($('actualProviders'),api.providers().map(id=>press(providerName(id),'pick-provider',id,id===model.provider)).join(''));
      }
      field.querySelector('.mode-picker')?.remove();
      if (!custom) {update(holder,'');return;}
      const modes=[...new Set(model.variants.filter(x=>x.catalog).map(x=>x.mode))];
      const choices=sameMode(model,v);
      const resolutions=[...new Set(choices.map(x=>x.catalog.quality))];
      const refs=inputs(side,v);
      const max=Math.max(...choices.filter(x=>x.resolution===v.resolution).map(x=>x.inputSeconds));
      const min=Math.min(...choices.filter(x=>x.resolution===v.resolution).map(x=>x.inputSeconds));
      const room=max-sum(refs), multi=v.catalog.maxRefs>1;
      const control='<div class="field"><label for="'+side+'Mode">Режим</label><select id="'+side+'Mode" data-mode>'+
        modes.map(m=>option(m,m,m===v.mode)).join('')+'</select></div>';
      field.insertAdjacentHTML('beforeend','<div class="mode-picker">'+control+'</div>');
      const refFields=refs.length?'<div class="references"><div><strong>Исходные видео, с</strong>'+
        (multi?'<button class="quiet" type="button" data-add '+(room<1||refs.length>=v.catalog.maxRefs?'disabled':'')+'>＋ Добавить</button>':'')+'</div>'+
        refs.map((n,i)=>'<div class="ref-row"><label for="'+side+'Input'+i+'">Видео '+(i+1)+'</label><div class="counter">'+
          '<button type="button" aria-label="Уменьшить длину видео '+(i+1)+'" data-bump="-1" '+(n<=min?'disabled':'')+'>−</button>'+
          '<input type="number" inputmode="numeric" id="'+side+'Input'+i+'" data-ref="'+i+'" min="'+min+'" max="'+(n+room)+'" value="'+n+'">'+
          '<button type="button" aria-label="Увеличить длину видео '+(i+1)+'" data-bump="1" '+(room<=0?'disabled':'')+'>+</button></div>'+
          (refs.length>1?'<button class="quiet" aria-label="Убрать видео '+(i+1)+'" type="button" data-remove="'+i+'">'+api.removeIcon+'</button>':'')+'</div>').join('')+
          '<small>Сумма '+sum(refs)+' из '+max+' с'+(v.catalog.mode.startsWith('Монтаж')?' · результат равен исходнику':'')+'</small></div>':'';
      let extra='';
      if(v.catalog.offer && api.offerOpen()) extra='<label class="offer"><input type="checkbox" data-offer '+(v.catalog.promo?'checked':'')+'>Применить акцию Kling до 21.12, если доступна в аккаунте</label>';
      update(holder,'<div><div class="field-name">Разрешение</div><div class="switches" role="group" aria-label="Разрешение">'+
        resolutions.map(q=>press(q==='480p' && v.catalog.offer?'480p Draft':q,'quality',q,q===v.catalog.quality)).join('')+'</div></div>'+refFields+extra);
    }
    function bindPicker(side) {
      const field=$(names[side]).parentElement;
      field.addEventListener('change',e=>{
        if (!e.target.hasAttribute('data-mode')) return;
        const {model,variant:v}=current(side);
        const modes=model.variants.filter(x=>x.mode===e.target.value&&x.catalog?.promo===v.catalog.promo);
        const res=modes.filter(x=>x.resolution===v.resolution);
        const subset=res.length?res:modes;
        selectVariant(side,subset.find(x=>x.inputSeconds===v.inputSeconds)||subset[0]);
        $(side+'Mode')?.focus({preventScroll:true});
      });
      const chooseRefs = (list,v,model)=>selectVariant(side,sameMode(model,v).find(x=>x.resolution===v.resolution && x.inputSeconds===sum(list)),list);
      on(side+'Choices', e=>{
        const el=e.target;
        const {model,variant:v}=current(side);
        if(el.hasAttribute('data-offer')){
          selectVariant(side,model.variants.find(x=>x.mode===v.mode && x.resolution===v.resolution && x.catalog.promo===el.checked));
        }
        if(el.hasAttribute('data-ref')){
          const refs=[...inputs(side,v)];
          const n=Math.max(+el.min,Math.min(+el.max,Math.round(Number(el.value)||1)));
          refs[+el.dataset.ref]=n;
          el.value=n;
          chooseRefs(refs,v,model);
        }
      },'change');
      on(side+'Choices',e=>{
        const btn=e.target.closest('button');
        if(!btn)return;
        const {model,variant:v}=current(side);
        const refs=[...inputs(side,v)], modes=sameMode(model,v);
        if(btn.dataset.quality) {
          const opts=modes.filter(x=>x.catalog.quality===btn.dataset.quality);
          selectVariant(side,opts.find(x=>x.inputSeconds===v.inputSeconds)||opts[0]);
        } else if (btn.hasAttribute('data-add')){
          const max=Math.max(...modes.filter(x=>x.resolution===v.resolution).map(x=>x.inputSeconds));
          chooseRefs([...refs,Math.min(5,max-sum(refs))],v,model);
        } else if(btn.hasAttribute('data-remove')){
          refs.splice(+btn.dataset.remove,1);chooseRefs(refs,v,model);
        } else if(btn.hasAttribute('data-bump')){
          const input=btn.parentElement.querySelector('input');
          input.value=+input.value + Number(btn.dataset.bump);
          input.dispatchEvent(new Event('change',{bubbles:true}));
        }
      });
    }
    function row(name,val){return '<div class="cost-row"><span>'+esc(name)+'</span><strong>'+esc(val)+'</strong></div>';}
    function breakdown(result,side) {
      const {model,variant:v,duration:d,units,unitRub,pricingMode}=result;
      const pack=calc.readPackage(model.provider,api.settings(),api.data());
      const c=v.catalog, input=v.inputSeconds||0, refs=inputs(side,v);
      const extra=c?.formula==='minimum'?Math.max(input,d):c?.formula==='sum'?input:0;
      const unit=formattedUnit(model.provider);
      const manual=pricingMode.startsWith('manual');
      const duration=refs.length?refs.join(' + ')+' с входа · '+d+' с выхода':d+' с результата';
      const source=manual?'Свой тариф':result.quoteStatus==='exact'?'Проверено':result.quoteStatus==='estimate'?'По формуле':v.status==='unverified'?'Предварительно':'Тариф';
      const parts=extra?'<div class="time-chart" aria-hidden="true"><i style="flex:'+d+'"></i><b style="flex:'+input+'"></b>'+(extra>input?'<em style="flex:'+(extra-input)+'"></em>':'')+'</div>':'';
      const detail=manual||!c||result.quoteStatus==='provided' ? duration : v.billing.type==='fixed_generation' ? 'За запрос · длина не влияет' :
        !c.rate ? d+(c.matchInput?' с исходника':' с')+' · по таблице SYNTX' :
        c.matchInput||c.audioInput ? d+(c.audioInput?' с аудио':' с исходника')+' × '+num(c.rate,2)+' '+unit :
        input && c.inputRate && c.inputRate!==c.rate ? d+' × '+num(c.rate,2)+' + '+input+' × '+num(c.inputRate,2)+' '+unit :
        (d+extra)+' с × '+num(c.rate,2)+' '+unit+(c.hdr?' + HDR '+c.hdr+' × '+d:'');
      return '<div class="cost-overline"><strong>'+num(units,3)+' '+unit+'</strong><span>'+source+'</span></div>'+parts+
        (extra?'<div class="time-key"><span>'+(c.extend?'Продление ':'Выход ')+d+' с</span><span>Вход '+refs.join(' + ')+' с</span>'+(extra>input?'<span>Минимум +'+(extra-input)+' с</span>':'')+'</div>':'')+
        row(manual?'Условия':c?'Расчёт':providerName(model.provider),detail)+
        row('Пакет',num(pack.price,6)+' '+pack.currency+' / '+num(pack.units)+' '+unit)+
        row('Цена за 1 '+unit,unitMoney(unitRub))+
        (c?.note?'<details class="note-details"><summary>'+(c.id==='30v'?'Ставка расходится с руководством':'Условия модели')+'</summary>'+esc(c.note)+'</details>':'')+
        (result.calculationNote && (!c || model.provider==='syntex')?'<small>'+esc(result.calculationNote)+'</small>':'');
    }
    function showResult(side,r) {
      if(side==='calc'){
        $('transferCalc').disabled=!r;
        $('resultStatus').hidden=true;
        if(r) $('resultMeta').innerHTML=breakdown(r,side);
        if(!$('comparisonList').hidden) compare(r);
      }else{
        $('recordPrice').textContent=r?money(r.rub):'—';
        if (r) {
          const box=$('actualDraftResult');
          box.querySelector(':scope > span')?.remove();
          box.insertAdjacentHTML('beforeend','<div class="quote-meta">'+breakdown(r,side)+'</div>');
        }
        last();
      }
    }
    function last(){
      const items=api.records(), item=items.at(-1);
      $('expenseCount').textContent='· '+items.length;
      const archived = item && api.retiredExpense(item);
      $('repeatLast').disabled=!item || Boolean(archived);
      $('repeatPrice').textContent=archived?'Архив':item?money(item.rub):'—';
      $('lastExpense').textContent=item?'Последняя запись · '+(item.modelName||item.modelId)+' · '+item.duration+' с · '+money(item.rub):'После первой записи её можно будет повторить по той же цене.';
    }
    function clearUndo(){
      clearTimeout(undoTimer);$('expenseUndo').hidden=true;$('expenseUndo').querySelector('button').onclick=null;
    }
    function undo(record, removedIndex=-1) {
      clearUndo();
      const p=api.project().id,epoch=api.epoch();
      const box=$('expenseUndo');
      box.querySelector('span').textContent=(removedIndex<0?'Записано ':'Удалено ')+money(record.rub);
      box.querySelector('button').onclick=()=>{
        clearUndo();
        if(api.project()?.id!==p || api.project().status!=='active' || epoch!==api.epoch())return;
        const items=api.records(), i=items.findIndex(x=>x.id===record.id);
        if (removedIndex<0 && i!==-1 && items[i].recordedAt===record.recordedAt && items[i].rub===record.rub)items.splice(i,1);
        else if(removedIndex>=0 && i===-1)items.splice(removedIndex,0,record);
        else return;
        api.commitRecords();
      };
      box.hidden=false;
      undoTimer=setTimeout(clearUndo,9000);
    }
    function history(){
      const query=$('findProject').value.trim().toLowerCase();
      let count=0;
      for(const state of ['active','completed']){
        const group=$(state+'ProjectsGroup');
        let visible=0;
        for(const row of group.querySelectorAll('.history-item')){
          row.hidden=(filter!=='all' && filter!==state) || !row.querySelector('strong').textContent.toLowerCase().includes(query);
          if(!row.hidden) visible++;
        }
        group.hidden=visible===0;
        count+=visible;
      }
      $('noProjects').hidden=count>0;
      all('[data-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.filter===filter)));
    }
    const privateCost=()=>api.project()?.meta?.costOnly===true;
    function project(){
      const p=api.project(), key=p?p.id+'-'+p.status:'';
      const changed=key!==projectKey;
      document.querySelector('#projects > .section-head').hidden=Boolean(p);
      $('projectHistory').hidden=Boolean(p);
      $('projectEmpty').hidden=Boolean(p)||api.projects().length>0;
      if(changed){
        projectKey=key;clearUndo();stage=p?.status==='completed'?'outcome':'actual';
        if(!p){filter='all';$('findProject').value='';}
        up();
      }
      if (!p) {history();return;}
      if (privateCost() && stage==='estimate') stage='actual';
      const done=p.status==='completed';
      const read=$('savedEstimate');
      read.hidden=!done||stage!=='estimate';
      if(!read.hidden) {
        const estimates=api.lines();
        read.innerHTML='<h3>Смета проекта</h3>'+estimates.map(i=>row((i.name||i.modelId)+' · '+(i.variant||i.variantId)+' · '+i.duration+' с · '+i.qty+' × '+i.generationsPerVideo,
          money(i.rub*i.qty*i.generationsPerVideo))).join('')+
          row('Изображения',$('estimateImageTotal').textContent)+row('Всего',$('grandTotal').textContent);
      }
      $('estimateDetails').hidden=stage!=='estimate'||done;
      $('estimateDetails').open=!$('estimateDetails').hidden;
      $('actualExpenses').hidden=stage!=='actual';
      $('actualExpenses').open=!$('actualExpenses').hidden;
      $('projectOutcome').hidden=stage!=='outcome';
      all('[data-stage]').forEach(button=>{
        button.disabled=false; button.setAttribute('aria-pressed',String(stage===button.dataset.stage));
      });
      if(!done) last();
    }
    function totals(t){
      $('expenseBadge').textContent=money(t.actualCost);
      $('estimateBadge').textContent=money(t.estimateCost);
      const showProfit=t.hasPrice && (t.actualVideoGenerations>0 || t.actualImages>0);
      $('outcomeBadge').textContent=t.costOnly?'Себестоимость':showProfit?money(t.actualProfit):'План и факт';
      $('outcomeBadge').classList.toggle('negative-value',showProfit && t.actualProfit<0);
      if(api.project()){
        if(api.project().status==='completed'&&stage==='estimate')project();
        if(api.project().status==='active'){
          last();$('addActualGeneration').disabled=$('recordPrice').textContent==='—';
        }
      }
    }
    function intoDraft(item) {
      if(!api.project()||api.project().status!=='active'||!api.providers().includes(item.provider))return;
      stage='actual';currentInputs.actual=item.inputs||[];
      api.draft(item);project();up();
    }
    function beginTransfer(){
      const {model,variant,duration}=current('calc');
      const available=api.projects().filter(p=>p.status==='active');
      $('targetProject').innerHTML=available.map(p=>option(p.name,p.id,api.project()?.id===p.id)).join('')+option('Создать новый проект…','',!available.length);
      $('transferSummary').textContent=model.name+' · '+variant.label+' · '+duration+' с · '+$('resultPrice').textContent;
      $('transferDialog').returnValue='';
      $('transferDialog').showModal();
    }
    function finishTransfer(){
      if($('transferDialog').returnValue!=='ok')return;
      const {model,variant,duration}=current('calc');
      pendingTransfer={provider:model.provider,modelId:model.id,variantId:variant.id,duration,inputs:inputs('calc',variant),manualUnits:$('manualUnits').value};
      const id=$('targetProject').value;
      if(!id) {api.create();return;}
      if(!api.projects().some(p=>p.id===id&&p.status==='active')){pendingTransfer=null;return;}
      api.view('projects');api.open(id);afterCreate();
    }
    function afterCreate(){
      const transfer=pendingTransfer;
      pendingTransfer=null;
      if (!transfer)return;
      if ($('projects').classList.contains('hidden'))api.view('projects',true,true);
      intoDraft(transfer);
    }
    function setRatePage(next){
      page=next;
      const help=document.querySelector('#tariffs .checker-card');
      const panels=document.querySelector('#tariffs .details');
      all('[data-rate-page]').forEach(x=>x.setAttribute('aria-pressed',String(page===x.dataset.ratePage)));
      $('rateCatalog').hidden=page!=='catalog';
      help.hidden=page!=='info';help.open=!help.hidden;
      panels.hidden=page==='catalog'||page==='info';panels.open=!panels.hidden;
      all('.settings-grid > .subcard').forEach(el=>{
        const group=el.querySelector('#exportData')?'data':el.matches('.manual-tariff-card,.custom-service-card')?'manual':'packages';
        el.hidden=group!==page;
      });
      $('dataStatus').hidden=page!=='data';
      if (page==='catalog' && api.data())catalog();
    }
    function supported(v,sec) {return api.durations(v).includes(sec);}
    function quote(model,v,d,refs) {
      try { return calc.calculateSelection(api.data(),api.settings(),model.id,v.id,d,
        api.settings().syntexManualUnits?.[[model.id,v.id,d].join('::')],refs); } catch {return null;}
    }
    function clickable(r,refs,body,cls){
      return '<button type="button" class="'+cls+'" data-to-model="'+esc(r.model.id)+'" data-variant="'+esc(r.variant.id)+'" data-duration="'+r.duration+'" data-inputs="'+esc(refs.join(','))+'">'+body+'</button>';
    }
    function compare(r){
      if(!r){
        $('comparisonList').textContent='Укажите стоимость выбранной генерации для сравнения.';return;
      }
      const v=r.variant, refs=v.catalog?.matchInput?[r.duration]:inputs('calc',v), choices=[];
      const q=String(v.resolution||'').toLowerCase();
      const video=hasVideo(v)||/omni-reference-video|omni-reference-\d|^video-/.test(v.id);
      const comparable=v.billing.type!=='fixed_generation' && !v.catalog?.audioInput && !v.catalog?.extend;
      for(const model of comparable?api.data().models:[]){
        if(!api.providers().includes(model.provider)||model.id===r.model.id||model.provider==='syntex')continue;
        const list=model.variants.filter(x=>x.catalog && !x.catalog.promo && x.resolution===q && hasVideo(x)===video &&
          (!video||x.inputSeconds===sum(refs)&&x.catalog.maxRefs>=refs.length) && supported(x,r.duration));
        const match=list.find(x=>x.mode===v.mode)||list.find(x=>x.catalog.mode===v.catalog?.mode)||list[0];
        if(!match)continue;
        const other=quote(model,match,r.duration,refs);
        if(other)choices.push(other);
      }
      const target=api.equivalent(r.model.id,v.id,refs,r.duration);
      if (target && r.model.provider!=='syntex'){
        const model=api.data().models.find(x=>x.id===target.modelId);
        const variant=model?.variants.find(x=>x.id===target.variantId);
        if(variant && supported(variant,r.duration)){
          const t=quote(model,variant,r.duration,target.inputs);
          if(t)choices.push({...t,warning:target.warning || (t.quoteStatus==='provided'?'цена пользователя':'')});
        }
      }
      const ordered=choices.sort((a,b)=>a.rub-b.rub);
      $('comparisonList').innerHTML='<div class="journal-head"><h3>Сравнение с '+esc(r.model.name)+'</h3><button type="button" class="quiet" data-close-compare>Закрыть</button></div>'+
        '<p class="muted">'+esc(v.label)+' · '+r.duration+' с · '+money(r.rub)+'. Режимы могут отличаться. Нажмите на строку для расчёта.</p>'+
        (ordered.map(o=>clickable(o,o.variant.inputSeconds?refs:[],'<span>'+(o.model.provider==='syntex'?'SYNTX · ':'')+esc(o.model.name)+'<small>'+esc(o.variant.label)+(o.warning?' · '+esc(o.warning):o.quoteStatus==='estimate'?' · по формуле':'')+'</small></span><span>'+num(o.units)+' '+formattedUnit(o.model.provider)+'</span><strong>'+money(o.rub)+'</strong><span class="'+(o.rub<r.rub?'saved':'')+'">'+(o.rub>r.rub?'+':'')+money(o.rub-r.rub)+'</span>','compare-line')).join('')||
        '<p>Нет сопоставимых цен для этих параметров. Уточните режим или задайте ставку в разделе «Свои тарифы».</p>');
    }
    function catalog(){
      if(!api.data() || page!=='catalog')return;
      const providers=api.providers();
      if(!providers.includes(service))service='kling';
      update($('catalogProviders'),providers.map(id=>press(providerName(id),'catalog-provider',id,service===id)).join(''));
      const term=$('findModel').value.trim().toLowerCase();
      const models=api.data().models.filter(m=>m.provider===service &&
        (m.name.toLowerCase().includes(term) || m.variants.some(v=>!v.archive && v.label.toLowerCase().includes(term))));
      const html=models.map(m=>{
        const variants=m.variants.filter(v=>!v.archive&&!v.billing.localQuote&&!v.catalog?.promo);
        const modes=[...new Set(variants.map(v=>v.mode||v.label))];
        const res=[...new Set(variants.map(v=>v.catalog?.quality||v.resolution).filter(q=>q && q!=='—'))];
        const open=expanded===m.id;
        let table='';
        if(open){
          const selected=variants.find(v=>v.id===catalogChoice)||
            variants.find(v=>term && v.label.toLowerCase().includes(term))||variants[0];
          const split=selected.catalog && !selected.catalog.flat;
          const subset=split?sameMode(m,selected).filter(x=>x.inputSeconds===selected.inputSeconds):[selected];
          const ds=api.durations(selected);
          const fixed=selected.billing.type==='fixed_generation';
          const columns=fixed?[1]:ds.length<=8?ds:ds.filter((t,i)=>!i||i===ds.length-1||t%5===0||subset.some(v=>v.catalog?.samples[t]));
          const controls=split?'<label>Режим<select data-catalog-mode>'+modes.map(n=>option(n,n,n===selected.mode)).join('')+'</select></label>'+
            (selected.inputSeconds?'<label>Вход, всего<select data-catalog-ref>'+variants.filter(v=>v.mode===selected.mode&&v.resolution===selected.resolution).sort((a,b)=>a.inputSeconds-b.inputSeconds).map(v=>option(v.inputSeconds+' с',v.id,v.id===selected.id)).join('')+'</select></label>':''):
            '<label>Режим и качество<select data-catalog-ref>'+variants.map(v=>option(v.label,v.id,v.id===selected.id)).join('')+'</select></label>';
          table='<div class="catalog-table"><div class="catalog-controls">'+controls+'</div>'+
            '<small>Стоимость в '+(formattedUnit(service)==='кр.'?'кредитах':'токенах')+'. Выберите цену, чтобы открыть калькулятор. <b class="saved">●</b> Оценка сервиса · ≈ расчёт · — нет цены.</small>'+
            '<div class="table-scroll"><table><thead><tr><th>Качество</th>'+columns.map(d=>'<th>'+(fixed?'За запрос':d+' с')+'</th>').join('')+'</tr></thead><tbody>'+
            subset.map(v=>'<tr><th>'+esc(v.catalog?.quality||v.resolution||'Видео')+'</th>'+columns.map(t=>{
              const refs=v.inputSeconds?[v.inputSeconds]:[];
              const r=quote(m,v,t,refs);
              const mark=r?.pricingMode?.startsWith('manual')?'свой ':r?.quoteStatus==='provided'?'вручную ':r?.quoteStatus==='exact'?'<b class="saved">●</b> ':r?.quoteStatus==='estimate'?'≈ ':'';
              return '<td>'+(r?clickable(r,refs,mark+num(r.units,3),'cell-quote'):'—')+'</td>';
            }).join('')+'</tr>').join('')+'</tbody></table></div>'+
            (selected.catalog?.note?'<p>'+esc(selected.catalog.note)+'</p>':'')+'</div>';
        }
        return '<article><button type="button" class="catalog-model" data-model="'+esc(m.id)+'" aria-expanded="'+open+'"><strong>'+esc(m.name)+'</strong><span>'+esc(res.join(' · ')||'Режимы и цены')+'</span><span>'+modes.length+' '+(modes.length===1?'режим':modes.length<=4?'режима':'режимов')+'</span><b aria-hidden="true">'+(open?'−':'+')+'</b></button>'+table+'</article>';
      }).join('');
      update($('catalogList'),html||'<p class="muted">У этого сервиса нет модели с таким названием.</p>');
    }
    function bindHelp() {
      const tip=$('projectTip');
      let anchor, timer, pinned=false;
      function hide(){
        clearTimeout(timer);
        anchor?.removeAttribute('aria-describedby');
        anchor=null; pinned=false; tip.hidden=true;
      }
      function show(button,lock) {
        hide();
        anchor=button; pinned=lock;
        tip.textContent=button.dataset.help;
        button.setAttribute('aria-describedby',tip.id);
        tip.hidden=false;
        const box=button.getBoundingClientRect();
        tip.style.maxWidth=(document.documentElement.clientWidth-24)+'px';
        tip.style.left=Math.max(12,Math.min(document.documentElement.clientWidth-tip.offsetWidth-12,box.left-18))+'px';
        tip.style.top=(box.bottom+8+tip.offsetHeight<innerHeight-12?box.bottom+8:Math.max(12,box.top-tip.offsetHeight-8))+'px';
      }
      all('[data-help]').forEach(button=>{
        button.addEventListener('pointerenter',e=>{
          if(e.pointerType==='mouse' && !pinned) timer=setTimeout(()=>show(button,false),320);
        });
        button.addEventListener('pointerleave',()=>{if(!pinned)hide();});
        button.addEventListener('focus',()=>{if(button.matches(':focus-visible'))show(button,false);});
        button.addEventListener('blur',hide);
        button.addEventListener('click',()=>pinned && anchor===button ? hide() : show(button,true));
      });
      document.addEventListener('pointerdown',e=>{if(anchor && !anchor.contains(e.target))hide();});
      document.addEventListener('keydown',e=>{if(e.key==='Escape')hide();});
      window.addEventListener('resize',hide);
      window.addEventListener('scroll',hide,{passive:true});
    }
    function bind(){
      bindHelp();
      bindPicker('calc');bindPicker('actual');
      setRatePage(page);
      $('actualProvider').parentElement.hidden=true;
      on('findModel',catalog,'input');on('findProject',history,'input');
      on('transferCalc',beginTransfer);on('transferDialog',finishTransfer,'close');
      on('cancelProjectName',()=>pendingTransfer=null);
      on('projectNameDialog',()=>pendingTransfer=null,'cancel');
      on('repeatLast',()=>$('actualList').querySelector('.actual-item:last-child .actual-repeat')?.click());
      on('compareModels',()=>{
        const list=$('comparisonList');
        list.hidden=!list.hidden;
        $('compareModels').setAttribute('aria-expanded',String(!list.hidden));
        if(!list.hidden){
          let r;
          try {r=api.calculate();} catch {}
          compare(r);list.scrollIntoView({block:'nearest'});
          if(innerWidth<800)list.scrollIntoView({block:'start'});
        }
      });
      on('catalogList',e=>{
        if(e.target.hasAttribute('data-catalog-mode')){
          const model=api.data().models.find(m=>m.id===expanded);
          catalogChoice=model.variants.find(v=>v.mode===e.target.value)?.id;
        }else catalogChoice=e.target.value;
        catalog();
      },'change');
      document.addEventListener('click',e=>{
        const b=e.target.closest('button');
        if(!b)return;
        const k=b.dataset;
        if(k.stage){if(k.stage==='estimate' && privateCost())return;if(k.stage!==stage)clearUndo();stage=k.stage;project();up();}
        if(k.filter){filter=k.filter;history();}
        if(k.ratePage)setRatePage(k.ratePage);
        if(b.hasAttribute('data-open-packages')){api.view('tariffs');setRatePage('packages');}
        if(b.hasAttribute('data-close-compare')){$('compareModels').click();up();}
        if(k.nudge){
          const slider=$(b.closest('#actualExpenses')?'actualDurationRange':'durationRange');
          slider.value=+slider.value + +k.nudge;
          slider.dispatchEvent(new Event('input'));
        }
        if(k.pickProvider){
          $('actualProvider').value=k.pickProvider;$('actualProvider').dispatchEvent(new Event('change'));
        }
        if(k.catalogProvider){service=k.catalogProvider;expanded='';$('findModel').value='';catalog();}
        if(k.model){expanded=expanded===k.model?'':k.model;catalogChoice='';catalog();}
        if(k.toModel){
          const model=api.data().models.find(m=>m.id===k.toModel), v=model?.variants.find(x=>x.id===k.variant);
          if(!v||!api.providers().includes(model.provider))return;
          currentInputs.calc=k.inputs?k.inputs.split(',').map(Number):[];
          $('comparisonList').hidden=true;$('compareModels').setAttribute('aria-expanded','false');
          api.choose(model,v,+k.duration);api.view('calculator');up();
        }
      });
    }
    bind();
    return {controls,showResult,inputs,history,project,totals,last,undo,afterCreate,intoDraft,catalog,
      restore:(side,refs,v)=>{currentInputs[side]=checkInputs(refs,v);},
      navigate:view=>{clearUndo();if(view==='tariffs')setRatePage(page);up();}};
  };
})();
