(function () {
  'use strict';
  const CACHE_KEY = 'ai-video-calc-v2-pricing-cache';
  const PRICING_URL = './data/pricing.json?v=5.3.0';
  const DREAMINA_SEEDANCE_25_MODELS = new Set([
    'dreamina-seedance-25'
  ]);
  const DREAMINA_SEEDANCE_25_VARIANTS = new Set([
    '480p',
    '720p',
    '1080p',
    'omni-reference-480p',
    'omni-reference-720p',
    'omni-reference-1080p'
  ]);

  function normalizePricing(data) {
    if (!data || !Array.isArray(data.models)) return data;
    // Older offline snapshots may still contain this retired service.
    if (data.providers?.['dreamina-plus']) {
      delete data.providers['dreamina-plus'];
      data.models = data.models.filter(m=>m.provider!=='dreamina-plus');
    }

    data.models.forEach(model => {
      if (!DREAMINA_SEEDANCE_25_MODELS.has(model?.id) || !Array.isArray(model.variants)) return;
      model.variants.forEach(variant => {
        if (!DREAMINA_SEEDANCE_25_VARIANTS.has(variant?.id) || !variant.billing) return;
        if (variant.billing.durationRange) {
          variant.billing.durationRange.min = 4;
        } else if (Array.isArray(variant.billing.allowedDurations)) {
          variant.billing.allowedDurations = [...new Set([4, ...variant.billing.allowedDurations.map(Number)])]
            .filter(Number.isFinite)
            .sort((a, b) => a - b);
        }
      });
    });

    return data;
  }

  async function loadPricing(forceNetwork = false) {
    if (window.__INLINE_PRICING__ && !forceNetwork) {
      return { data: normalizePricing(window.__INLINE_PRICING__), source: 'embedded' };
    }

    try {
      const response = await fetch(PRICING_URL + (forceNetwork ? `&t=${Date.now()}` : ''), { cache: forceNetwork ? 'no-store' : 'default' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = normalizePricing(await response.json());
      localStorage.setItem(CACHE_KEY, JSON.stringify(data));
      return { data, source: 'online' };
    } catch (error) {
      try {
        const cached = normalizePricing(JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'));
        if (cached) {
          localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
          return { data: cached, source: 'cached', warning: error.message };
        }
      } catch (_) {}
      if (window.__INLINE_PRICING__) return { data: normalizePricing(window.__INLINE_PRICING__), source: 'embedded', warning: error.message };
      throw error;
    }
  }

  // Only the dedicated loopback server can supply profile-specific quotes.
  // Keep the shared base, its offline cache and the owner's cloud settings independent.
  function mergeDreamina(base, local) {
    if (!local || local.schemaVersion !== 2 || !Array.isArray(local.models)) return base;
    const data = JSON.parse(JSON.stringify(base));
    for (const incoming of local.models) {
      if (incoming.provider !== 'dreamina' || !/^dreamina-(happywan(-prime)?|seedance-2(0(-fast|-mini)?|5(-draft|-flash)?|6(-flash)?))$/.test(incoming.id)) continue;
      let model = data.models.find(m => m.id === incoming.id);
      if (!model) {
        model = {id:incoming.id, name:incoming.name, provider:'dreamina', status:'unverified', variants:[]};
        data.models.push(model);
      }
      if (model.provider !== 'dreamina') continue;
      const additions = [];
      for (const v of incoming.variants) {
        if (!/^cli-(t2v|frames|first|image|video5|video10|video15)-(480p|720p|1080p|4k)$/.test(v.id) || !v.billing?.cli) continue;
        const old = model.variants.find(x => x.id === v.alias);
        if (old && old.resolution.toLowerCase() === v.resolution && v.billing.confirmedDurations.length) {
          // Legacy selection keeps its id, including any manual override.
          old.billing.localQuote = v.billing;
          old.label += local.published ? ' · тариф' : ' · CLI';
          old.billing.durationRange.min = Math.min(old.billing.durationRange.min, v.billing.durationRange.min);
        }
        additions.push(v);
      }
      const inputs = additions.filter(v => v.inputSeconds).sort((a,b)=>a.inputSeconds-b.inputSeconds);
      for (const low of inputs) {
        const high = inputs.find(v => v.inputSeconds > low.inputSeconds && v.resolution === low.resolution);
        if (!high || low.billing.failedDurations.length || high.billing.failedDurations.length) continue;
        const shared = low.billing.confirmedDurations.filter(d => high.billing.confirmedDurations.includes(d)
          && low.billing.unitsByDuration[d] > 0 && high.billing.unitsByDuration[d] > 0);
        if (shared.length < 2) continue;
        for (let input = low.inputSeconds+1; input < high.inputSeconds; input++) {
          const unitsByDuration = {};
          for (const d of shared) {
            const a = low.billing.unitsByDuration[d], b = high.billing.unitsByDuration[d];
            unitsByDuration[d] = Math.round(10 * (a + (b - a) * (input - low.inputSeconds) / (high.inputSeconds - low.inputSeconds))) / 10;
          }
          additions.push({...low, inputSeconds:input, id:'cli-video'+input+'-'+low.resolution,
            label:'Omni · видео '+input+' с · '+low.resolution, status:'unverified',
            billing:{...low.billing, unitsByDuration, estimatedInput:true, published:!!local.published, confirmedDurations:[], quoteDates:{}}});
        }
      }
      // Extend the input selector only where both video anchors support the same
      // per-second price. Keep these options explicitly marked as estimates.
      const extended = ['dreamina-seedance-26','dreamina-seedance-26-flash'].includes(incoming.id);
      for (const v of inputs.filter(item => item.inputSeconds === 15)) {
        const maxInput = extended ? 25 : incoming.id === 'dreamina-happywan' && v.resolution === '720p' ? 18 : 15;
        if (maxInput <= 15 || v.billing.failedDurations.length) continue;
        const prior = inputs.find(x => x.resolution === v.resolution && x.inputSeconds === 10);
        if (!prior || prior.billing.failedDurations.length) continue;
        const points = v.billing.confirmedDurations;
        if (points.length < 2) continue;
        const rate = v.billing.unitsByDuration[points[0]] / (points[0] + 15);
        if (!(rate > 0) || !points.every(d => v.billing.unitsByDuration[d] === (d + 15) * rate
            && prior.billing.unitsByDuration[d] === (d + 10) * rate)) continue;
        for (let input=16; input<=maxInput; input++) {
          const values = Object.fromEntries(points.map(d => [d, (d + input) * rate]));
          additions.push({...v, inputSeconds:input, id:'cli-video'+input+'-'+v.resolution,
            label:'Omni · видео '+input+' с · '+v.resolution, status:'unverified',
            billing:{...v.billing, unitsByDuration:values, estimatedInput:true, published:!!local.published,
              confirmedDurations:[], quoteDates:{}}});
        }
      }
      const legacy = model.variants.filter(v => !v.billing.cli);
      for (const v of legacy) {
        if (!v.billing.localQuote) v.label += ' · база';
      }
      if (additions.length) model.variants = [...additions, ...legacy];
      else if (!legacy.length) data.models.splice(data.models.indexOf(model),1);
    }
    data.dreaminaCheck = local.published ? {warning: 'Seedance 2.5 и 2.6 проверены 18.12.2026, остальные ставки Dreamina — 15.12.2026. Цена в вашем аккаунте может отличаться.'} : local;
    return data;
  }

  // Static public rates, credits/sec. Arrays separate output-only and video-reference rates.
  // This catalog is independent of the private updater, its profile and historical projects.
  function publishedPricing(base) {
    const rates = [
      ['happywan', 'HappyWan', 45, [7,15,29]],
      ['happywan-prime', 'HappyWan Prime', 45, [9,20,40]],
      ['seedance-26-flash', 'Seedance 2.6 Flash', 30, [null,10,25]],
      ['seedance-26', 'Seedance 2.6', 30, [null,[37,29],91,145]],
      ['seedance-25', 'Seedance 2.5', 30, [13,29,53,[145,102]]],
      ['seedance-25-flash', 'Seedance 2.5 Flash', 30, [11,24]],
      ['seedance-25-draft', 'Seedance 2.5 Draft', 30, [13]],
      ['seedance-20', 'Seedance 2.0', 15, [6,13,36,98]],
      ['seedance-20-mini', 'Seedance 2.0 Mini', 15, [4,5]],
      ['seedance-20-fast', 'Seedance 2.0 Fast', 15, [4,8]]
    ];
    const modes = [['first','Первый кадр'], ['frames','Два кадра'], ['image','Omni · фото'],
      ['t2v','Текст'], ['video5','Omni · видео',5], ['video10','Omni · видео',10], ['video15','Omni · видео',15]];
    const models = rates.map(([slug,name,max,prices]) => {
      const variants = [];
      for (const [kind,label,inputSeconds=0] of modes) {
        prices.forEach((value,i) => {
          if (value == null) return;
          const tariffDate = /^seedance-2[56]/.test(slug) ? '18.12.2026' : '15.12.2026';
          const resolution = ['480p','720p','1080p','4k'][i];
          const rate = Array.isArray(value) ? value[Number(inputSeconds>0)] : value;
          const unitsByDuration = {}, confirmedDurations = [];
          for (let d=4; d<=max; d++) {
            unitsByDuration[d] = rate*(d+inputSeconds);
            confirmedDurations.push(d);
          }
          let alias;
          if (slug==='seedance-25-flash' && kind==='frames') alias='keyframes-'+resolution;
          if (slug==='seedance-25' && kind==='frames' && i<3) alias=resolution;
          if (slug.startsWith('seedance-20') && kind==='t2v' && i>0) alias=resolution;
          variants.push({id:'cli-'+kind+'-'+resolution, label:label+' · '+resolution, resolution, alias,
            inputSeconds, audio:'—', status:'manual', billing:{cli:true, published:true, tariffDate,
              type:'duration_curve', durationRange:{min:4,max,step:1}, unitsByDuration,
              confirmedDurations, failedDurations:[], quoteDates:{}, roundDigits:1}});
        });
      }
      return {id:'dreamina-'+slug, name, provider:'dreamina', variants};
    });
    const data = mergeDreamina(base, {schemaVersion:2, models, published:true});
    if (!data.baseTariffDate || data.baseTariffDate < '2026-12-18') data.baseTariffDate = '2026-12-18';
    return data;
  }

  // A sample is [mode, resolution, input lengths, [[output, credits, optional offer], ...]].
  // Never synthesize a quote. Exact mode and input lengths must match an observation.
  const klingIds = {45:'45',40:'40','40v':'40','40h':'40-hdr','40vh':'40-hdr','40f':'40-flash','40fv':'40-flash',
    '30t':'30-turbo',30:'30','30a':'30','30v':'30',o1:'o1-old',o1v:'o1-old',26:'26','26a':'26',25:'25'};
  const modeNames = {
    'Текст':'t2v', 'Первый кадр':'first', 'Два кадра':'frames', 'Ключевые кадры':'keyframes',
    'Omni · фото':'image', 'Omni без видео':'omni-reference', 'Omni · 2 фото':'two-images',
    'Первый и промежуточный кадры':'intermediate', 'Omni с видео':'video',
    'Движение · видео и фото':'motion', 'Монтаж · длина исходника':'edit'
  };
  function catalogId(row, mode, res, input) {
    const short = res.replace(/p$/, '');
    const key = modeNames[mode];
    if (row.provider === 'Dreamina') return 'cli-' + key + (input || '') + '-' + res;
    if (['25','26','26a','30','30a','o1'].includes(row.id) && (key === 'keyframes' || row.id === 'o1'))
      return short + (row.id.endsWith('a') ? '-a' : '-na');
    if (row.id === '40f' && key === 'keyframes') return 'no-video-720';
    if (row.id === 'o1v' && key === 'motion' && input === 5) return 'video-input-' + short;
    if (row.id === '40v' && input === 5) return 'omni-reference-video-' + short;
    return key + (input || '') + (row.id === '30a' ? '-audio' : '') + '-' + short;
  }
  function catalogVariant(row, mode, quality, input, promo) {
    const res = quality.toLowerCase();
    const id = catalogId(row, mode, res, input) + (promo ? '-offer' : '');
    const rate = (promo ? row.promo : row.rates)[quality];
    const hdr = row.hdr?.[quality] || 0;
    const edit = modeNames[mode] === 'edit';
    const allowed = edit ? [input] : row.only;
    const min = allowed?.[0] || row.min, max = allowed?.at(-1) || row.max;
    const unitsByDuration = {}, samples = {};
    for (let t = min; t <= max; t++) {
      if (allowed && !allowed.includes(t)) continue;
      const extra = row.formula === 'minimum' ? Math.max(input, t) : row.formula === 'sum' ? input : 0;
      unitsByDuration[t] = rate * (t + extra) + hdr * t;
    }
    for (const [kind,q,refs,points] of row.samples) {
      if (q !== quality || refs.reduce((a,b)=>a+b,0) !== input ||
          (kind !== mode && !(kind === 'Omni · 2 видео и фото' && mode === 'Omni с видео'))) continue;
      for (const [t,price,offer] of points) {
        const value = promo ? offer : price;
        if (value == null) continue;
        unitsByDuration[t] = value;
        samples[t] = refs;
      }
    }
    let alias;
    if (row.id === 'dreamina-seedance-25-flash' && mode === 'Два кадра') alias='keyframes-'+res;
    if (row.id === 'dreamina-seedance-25' && res !== '4k' && mode === 'Два кадра') alias=res;
    if (row.id.startsWith('dreamina-seedance-20') && mode === 'Текст') alias=res;
    const audio = row.id === '30a' || row.id === '26a' ? ' · со звуком' :
      row.id === '30' || row.id === '26' ? ' · без звука' : '';
    const display = mode + audio;
    const label = display + (input ? ' · вход '+input+' с' : '') + ' · ' + quality + (promo ? ' · акция' : '');
    return {
      id, label, alias, resolution:res, inputSeconds:input, mode:display, status:'verified',
      catalog:{id:row.id,rate,hdr,formula:row.formula,mode,quality,promo,offer:Boolean(row.promo),
        maxRefs:row.formula === 'out' ? 1 : row.maxReferences || 5, samples, note:row.note || ''},
      billing:{type:'duration_table', unitsByDuration, ...(allowed ? {allowedDurations:allowed} : {durationRange:{min,max,step:1}})}
    };
  }
  // SYNTX samples: [mode, stable key, quality, input seconds, [[output, tokens, optional date], ...]].
  // For fixed quotes, 1 means one request. For matchInput, the duration comes from the source.
  // Keep the measured points independent of the formula used between them.
  function syntexVariant(row, mode, key, quality, input, checked) {
    const resolution = quality.split(' ')[0].toLowerCase();
    const id = row.flat ? key + (input ? '-in'+input : '') : key + (input || '') + '-' + resolution;
    const anchor = row.proportionalFrom;
    const point = anchor && row.samples.find(([,kind,q,seconds]) =>
      kind===key && q===quality && seconds===input)?.[4].find(([t])=>t===anchor);
    const rate = point ? point[1]/anchor : row.rates?.[quality];
    const inputRate = row.inputRates?.[quality] ?? rate;
    const formula = row.formula || 'out';
    const unitsByDuration = {}, samples = {}, previousDates = {};
    // Discrete quotes and per-request fees never imply a rate per second.
    const durations = !rate ? [] : row.only || Array.from({length:row.max-row.min+1}, (_,i)=>row.min+i);
    for (const t of durations) {
      // Work in hundredths. Kling Omni discards the second decimal, even at x.x9.
      const extra = formula === 'minimum' ? Math.max(input,t) : formula === 'sum' ? input : 0;
      const units = Math.round(rate*100)*t + Math.round(inputRate*100)*extra;
      unitsByDuration[t] = formula === 'minimum' ? Math.floor(units/10)/10 : units/100;
    }
    for (const [,kind,q,seconds,points] of row.samples) {
      if (kind !== key || q !== quality || (!row.matchInput && seconds !== input)) continue;
      for (const [t,price,date] of points) {
        if (row.matchInput && t !== seconds) continue;
        unitsByDuration[t] = price;
        samples[t] = seconds ? [seconds] : [];
        if (date) previousDates[t] = date;
      }
    }
    const label = [row.flat && row.name, mode, input && 'вход '+input+' с',
      quality === '—' ? '' : quality].filter(Boolean).join(' · ');
    const billing = row.fixed
      ? {type:'fixed_generation', units:unitsByDuration[1], durationRange:{min:1,max:60,step:1,generic:true}}
      : {type:'duration_table', unitsByDuration, ...(row.only ? {allowedDurations:row.only} :
        {durationRange:{min:row.min,max:row.max,step:1}})};
    const alias = row.modelId === 'syntx-seedance' && key.startsWith('i2v-') ? key.slice(4) : undefined;
    return {
      id, label, alias, resolution, mode:row.flat ? row.name+' · '+mode : mode, inputSeconds:input, status:row.provided?'unverified':'verified',
      catalog:{id:row.modelId, quality, mode, promo:false, rate, inputRate, formula,
        flat:!!row.flat, matchInput:!!row.matchInput, maxRefs:row.maxRefs || 1, samples,
        previousDates, ...(row.provided ? {provided:row.provided,anchor} : {checked:row.checked || checked}),
        audioInput:!!row.audioInput, extend:!!row.extend, note:row.note || ''},
      billing
    };
  }

  function withSyntex(data) {
    const catalog = data.syntexCatalog;
    if (!catalog?.rows?.length) return data;
    const changed = new Map();
    for (const row of catalog.rows) {
      const id = row.modelId;
      if (!changed.has(id)) {
        const previous = data.models.find(m=>m.id===id && m.provider==='syntex');
        changed.set(id, {id, provider:'syntex', name:row.name, ...previous,
          ...(row.provided ? {status:'unverified',sourceId:'user-provided',sourceNote:row.note} :
            {status:'verified',sourceId:'syntx-video-live', verifiedAt:catalog.lastChecked || catalog.checked,
             sourceNote:catalog.source+(row.flat ? '. Дата проверки указана для отдельных режимов.' : '')}),
          variants:[]});
      }
      const model = changed.get(id);
      // Start new video selections at 5 s. A saved selection retains its own input length.
      const inputs = row.inputs || (row.maxInput ? [5,...Array.from({length:row.maxInput},(_,i)=>i+1)
        .filter(t=>t!==5 && t>=(row.minInput||1))] : [0]);
      const seen = new Set();
      for (const [mode,key,quality] of row.samples) {
        const group = key+'::'+quality;
        if (seen.has(group)) continue;
        seen.add(group);
        for (const input of inputs) {
          model.variants.push(syntexVariant(row,mode,key,quality,input,catalog.checked));
        }
      }
    }
    for (const model of changed.values()) {
      const old = data.models.find(m=>m.id===model.id);
      for (const v of old?.variants || []) {
        const fresh = model.variants.find(x=>x.id===v.id);
        // Keep unverified modes, manual keys and old projects on their existing IDs.
        if (!fresh) {
          const manual=v.billing.type==='manual_required' && !/ручн/iu.test(v.label);
          model.variants.push(manual ? {...v,label:v.label+' · вручную'} : v);
        }
        else if (model.id.startsWith('syntx-happywan') && v.id.startsWith('t2v-')) {
          for (const t of v.billing.confirmedDurations || []) {
            if (fresh.catalog.samples[t] || v.billing.unitsPerSecond*t !== fresh.billing.unitsByDuration[t]) continue;
            fresh.catalog.samples[t] = [];
            (fresh.catalog.previousDates ||= {})[t] = old.verifiedAt;
          }
        }
      }
      if (model.variants.every(v=>v.catalog && !v.catalog.provided)) model.status='verified';
    }
    const first = data.models.findIndex(m=>m.provider==='syntex');
    data.models = data.models.filter(m=>!changed.has(m.id));
    data.models.splice(Math.max(0,first),0,...changed.values());
    return data;
  }

  function withCatalog(data, includeDreamina = true) {
    const catalog = data.videoCatalog;
    if (!catalog?.rows?.length) return data;
    const models = new Map();
    for (const row of catalog.rows) {
      const dreamina = row.provider === 'Dreamina';
      if (dreamina && !includeDreamina && row.id !== 'dreamina-seedance-10-fast') continue;
      const key = dreamina ? row.id.replace(/-video$/,'') : 'kling-' + klingIds[row.id];
      if (!models.has(key)) models.set(key,{id:key,name:row.name,provider:row.provider.toLowerCase(),status:'verified',variants:[]});
      const model = models.get(key);
      const kinds = new Set(row.samples.map(sample=>sample[0]).filter(m=>m !== 'Omni · 2 видео и фото'));
      if (row.id === '40' || row.id === '40f') kinds.add('Текст');
      if (row.id === '30t') kinds.add('Первый кадр');
      const video = row.formula !== 'out' || ['30v','o1v'].includes(row.id);
      for (const kind of kinds) {
        for (const q of Object.keys(row.rates)) {
          const max = row.id.startsWith('40') ? 30 : row.id.includes('seedance-26') ? 25 :
            row.id === 'dreamina-happywan-video' && q === '720p' ? 18 : row.id === 'o1v' ? 10 : 15;
          const min = modeNames[kind] === 'edit' ? row.min : 1;
          const inputs = video ? [5,...Array.from({length:max-min+1},(_,i)=>min+i).filter(i=>i!==5)] : [0];
          for (const input of inputs) {
            model.variants.push(catalogVariant(row,kind,q,input,false));
            if (row.promo) model.variants.push(catalogVariant(row,kind,q,input,true));
          }
        }
      }
    }
    for (const model of models.values()) {
      // Preserve the saved IDs and labels of old quotes. They do not appear in new forms.
      const legacy = data.models.find(m=>m.id===model.id);
      for (const v of legacy?.variants || []) {
        if (model.variants.some(x=>x.id===v.id)) continue;
        let target = model.variants.find(x=>x.alias===v.id);
        if (!target && v.id.startsWith('omni-reference-')) {
          target = model.variants.find(x=>x.inputSeconds===5 && x.resolution===v.resolution.toLowerCase());
        }
        model.variants.push({...v,archive:true,replacement:target?.id,
          label:v.label+' · архив',billing:target ? target.billing : v.billing});
      }
    }
    const ordered = [...models.values()].sort((a,b)=>a.provider===b.provider ?
      a.provider==='kling' ? 0 : b.name.localeCompare(a.name,'en',{numeric:true}) : a.provider === 'kling' ? -1 : 1);
    data.models = [...ordered,...data.models.filter(m=>!models.has(m.id))];
    if (includeDreamina) data.dreaminaCheck = {warning:'Оценки Dreamina и Kling от 18.12.2026. Списание может зависеть от условий аккаунта.'};
    return withSyntex(data);
  }

  async function localPricing(base) {
    if (window.location?.origin !== 'http://127.0.0.1:8416') {
      if (!window.location?.origin) return base;
      return base.videoCatalog ? withCatalog(JSON.parse(JSON.stringify(base))) : withSyntex(publishedPricing(base));
    }
    base = withCatalog(JSON.parse(JSON.stringify(base)), false);
    try {
      const response = await fetch('./data/pricing.dreamina.local.json', {
        cache:'no-store', headers:{'X-Calc-Local':'1'}, signal:AbortSignal.timeout(20000)
      });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const local = await response.json();
      if (!local.models) return {...base, dreaminaCheck:local};
      return mergeDreamina(base, local);
    } catch (e) {
      return {...base, dreaminaCheck:{warning:'Нет локального снимка Dreamina. ' + e.message}};
    }
  }
  window.AIVideoPricing = { loadPricing, normalizePricing, localPricing, mergeDreamina };
})();
