(function () {
  'use strict';
  const CACHE_KEY = 'ai-video-calc-v2-pricing-cache';
  const PRICING_URL = './data/pricing.json?v=4.8.0';
  const DREAMINA_SEEDANCE_25_MODELS = new Set([
    'dreamina-seedance-25',
    'dreamina-plus-seedance-25'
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

  async function localPricing(base) {
    if (window.location?.origin !== 'http://127.0.0.1:8416') {
      return window.location?.origin ? publishedPricing(base) : base;
    }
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
