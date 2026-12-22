(function () {
  'use strict';

  function safeNumber(value, fallback = 0) {
    const n = Number(String(value ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  }

  // FX is stored in market units per USD. Only the USD → RUB leg bears the markup.
  const SWEDEN = Object.freeze({ price: 169, currency: 'SEK', units: 1575, preset: 'individual-se' });
  const DEFAULT_FX = Object.freeze({
    usdRub: 83.315541, usdSek: 10.558634, markupMode: 'percent', markupValue: 3,
    rateSource: 'reserve', rateDate: '2026-12-18T00:02:31.000Z', rateUpdatedAt: '', manualRate: false
  });
  const packages = {
    kling: { price: 8.8, currency: 'USD', units: 660, preset: 'standard-monthly' },
    syntex: { price: 1690, currency: 'RUB', units: 680, preset: 'pro-monthly' },
    dreamina: SWEDEN
  };
  const positive = (v, fallback) => Number.isFinite(+v) && +v > 0 ? +v : fallback;
  const currencyOf = (v, fallback) => ['USD','SEK','RUB'].includes(v) ? v : fallback;
  const packageKeys = id => ({
    price: id+'PackagePrice', currency: id+'PackageCurrency', preset: id+'PackagePreset',
    units: id+(id === 'kling' ? 'PackageCredits' : 'PackageTokens'),
    legacy: id+(id === 'syntex' ? 'PackageRub' : 'PackageUsd')
  });

  function rates(s = {}) {
    const usdRub = positive(s.usdRub, DEFAULT_FX.usdRub);
    const usdSek = positive(s.usdSek, DEFAULT_FX.usdSek);
    const markupMode = ['none','percent','fixed'].includes(s.markupMode) ? s.markupMode : 'percent';
    const markupValue = markupMode === 'none' ? 0 : Math.max(0, safeNumber(s.markupValue ?? 3, 3));
    const effectiveUsdRub = markupMode === 'percent' ? usdRub * (1 + markupValue / 100) : usdRub + markupValue;
    if (!Number.isFinite(effectiveUsdRub)) throw Error('Слишком большая надбавка');
    return { usdRub, usdSek, markupMode, markupValue, effectiveUsdRub };
  }

  function marketPair(data, cbr = false) {
    const nominal = c => +c?.Value / +c?.Nominal;
    const usdRub = cbr ? nominal(data?.Valute?.USD) : +data?.rates?.RUB;
    const usdSek = cbr ? usdRub / nominal(data?.Valute?.SEK) : +data?.rates?.SEK;
    const date = cbr ? data?.Date : data?.time_last_update_utc;
    if (!positive(usdRub) || !positive(usdSek) || (!cbr && data?.base_code !== 'USD') || !Number.isFinite(Date.parse(date))) {
      throw Error('Нет полной пары USD/RUB и USD/SEK');
    }
    return { usdRub, usdSek, rateSource: cbr ? 'cbr' : 'exchange', rateDate: new Date(date).toISOString() };
  }

  function readPackage(id, s = {}, pricing) {
    const defaults = packages[id];
    if (!defaults || !Object.hasOwn(packages, id)) {
      const provider = pricing?.providers?.[id];
      if (!provider?.custom) throw Error('Неизвестный провайдер');
      const p = provider.package;
      return { price: positive(p?.price, provider.unitPriceRub), currency: currencyOf(p?.currency,'RUB'),
        units:positive(p?.units,1), preset:'custom' };
    }
    const k = packageKeys(id);
    const native = positive(s[k.price]) && currencyOf(s[k.currency]);
    const legacy = !native && positive(s[k.legacy]);
    if (!native && !legacy) return {...defaults};
    const price = native ? Number(s[k.price]) : Number(s[k.legacy]);
    const currency = native ? s[k.currency] : (id === 'syntex' ? 'RUB' : 'USD');
    const units = positive(s[k.units], defaults.units);
    if (id === 'dreamina' && currency === 'USD') {
      // The corrected 4.8 export stored the exact USD equivalent of 169 SEK.
      if ((price === 11 && units === 3885) ||
          (!native && units === 1575 && Math.abs(price - 169 / DEFAULT_FX.usdSek) < 0.000001)) return {...SWEDEN};
    }
    return { price, currency, units, preset: s[k.preset] || 'custom' };
  }

  function packageCost(pack, settings) {
    const fx = rates(settings);
    const {price, currency, units} = pack;
    if (!positive(price) || !positive(units) || !currencyOf(currency)) throw Error('Проверьте цену, валюту и объём пакета');
    const packageUsd = currency === 'SEK' ? price / fx.usdSek : currency === 'RUB' ? price / fx.usdRub : price;
    const packageRub = currency === 'RUB' ? price : packageUsd * fx.effectiveUsdRub;
    const unitRub = packageRub / units;
    if (![packageUsd,packageRub,unitRub].every(n => Number.isFinite(n) && n > 0)) throw Error('Недопустимая стоимость пакета');
    return { ...fx, packageUsd, packageRub, unitRub, markupApplied: currency !== 'RUB' && fx.markupValue > 0 };
  }

  function writePackage(s, id, pack) {
    const k = packageKeys(id);
    const cost = packageCost(pack, s);
    s[k.price] = pack.price;
    s[k.currency] = pack.currency;
    s[k.units] = pack.units;
    s[k.preset] = pack.preset;
    // Compatibility values for old readers only. Never use as input for a native package.
    s[k.legacy] = id === 'syntex' ? cost.packageRub : cost.packageUsd;
  }

  function normalizeFinance(value = {}) {
    const out = {...DEFAULT_FX, ...value, ...rates(value), financeVersion:1};
    delete out.effectiveUsdRub;
    out.manualRate = value.manualRate === true;
    if (!value.rateSource && positive(value.usdRub)) {
      out.rateSource = 'legacy';
      out.rateDate = '';
    }
    for (const id of Object.keys(packages)) writePackage(out, id, readPackage(id, value));
    return out;
  }

  function unitPriceRub(providerId, settings, pricing) {
    if (!pricing?.providers?.[providerId]) throw Error('Неизвестный провайдер');
    return packageCost(readPackage(providerId, settings, pricing), settings).unitRub;
  }

  function financeSnapshot(item, settings, pack, packageName, at, operation = 'record') {
    const cost = packageCost(pack, settings);
    const rub = item.units * cost.unitRub;
    if (!Number.isFinite(rub) || rub < 0) throw Error('Недопустимая сумма записи');
    return {
      version:1, operation, recordedAt:at, provider:item.provider,
      modelId:item.modelId, modelName:item.modelName || item.name || item.modelId,
      variantId:item.variantId, variantLabel:item.variantLabel || item.variant || item.variantId,
      duration:item.duration, ...(item.inputs?.length ? {inputs:[...item.inputs]} : {}), units:item.units, packageName, packagePreset:pack.preset,
      packageCurrency:pack.currency, packagePrice:pack.price, packageCredits:pack.units,
      ...cost, rateSource:settings.rateSource, rateDate:settings.rateDate, rateUpdatedAt:settings.rateUpdatedAt, rub
    };
  }

  function repeatSnapshot(source, at) {
    // Older rows lack some fields. Never claim today's subscription was used for them.
    const financial = source.finance || {
      version:1, provider:source.provider, modelId:source.modelId, modelName:source.modelName,
      variantId:source.variantId, variantLabel:source.variantLabel, duration:source.duration,
      units:source.units, rub:source.rub, unitRub:source.unitRub ?? (source.units ? source.rub/source.units : null),
      usdRub:source.usdRub ?? null, usdSek:null, packageName:'Архивная запись',
      packagePrice:null, packageCurrency:null, packageCredits:null, markupMode:null, markupValue:null,
      effectiveUsdRub:null, legacy:true
    };
    return {...financial, operation:'repeat', repeatedFrom:source.id, recordedAt:at};
  }

  function repriceProject(project, provider, pack, packageName, settings, scope, at) {
    if (!['both','estimate','actual'].includes(scope) || project.deletedAt || provider === 'dreamina-plus') {
      throw Error('Пересчёт недоступен');
    }
    if (project.meta?.costOnly && scope !== 'actual') throw Error('В режиме по себестоимости пересчитываются только расходы');
    const before = calculateProject(project.items, project.meta, project.actualItems);
    let count = 0, skipped = 0;
    const updated = {...project};
    for (const key of ['items','actualItems']) {
      if ((scope === 'actual' && key === 'items') || (scope === 'estimate' && key === 'actualItems')) continue;
      updated[key] = project[key].map(item => {
        if (item.provider !== provider) return item;
        if (!(item.units > 0) || item.calcError || !Number.isFinite(item.rub)) { skipped++; return item; }
        const finance = financeSnapshot(item, settings, pack, packageName, at, 'reprice');
        if (item.rub === finance.rub) return item;
        count++;
        const previous = { rub:item.rub, unitRub:item.unitRub, usdRub:item.usdRub, finance:item.finance, replacedAt:at };
        return { ...item, rub:finance.rub, unitRub:finance.unitRub, usdRub:finance.usdRub, finance,
          costHistory:[...(item.costHistory || []), previous] };
      });
    }
    const after = calculateProject(updated.items, project.meta, updated.actualItems);
    return {project:updated, count, skipped, before, after};
  }

  function billableUnits(billing, duration, manualUnits) {
    const d = safeNumber(duration, 5);
    switch (billing.type) {
      case 'rate_per_second':
        {
          const units = safeNumber(billing.unitsPerSecond) * d;
          if (billing.roundDigits == null) return units;
          const precision = Math.max(0, Math.min(4, Math.round(safeNumber(billing.roundDigits, 1))));
          const factor = 10 ** precision;
          return Math.round((units + Number.EPSILON) * factor) / factor;
        }
      case 'duration_table': {
        const key = String(d);
        if (!(key in billing.unitsByDuration)) throw new Error('Для этой длительности нет тарифа');
        return safeNumber(billing.unitsByDuration[key]);
      }
      case 'duration_curve': {
        const points = Object.entries(billing.unitsByDuration || {})
          .map(([seconds, units]) => [safeNumber(seconds), safeNumber(units)])
          .filter(([seconds, units]) => seconds > 0 && (units > 0 || (billing.cli && units === 0)))
          .sort((a, b) => a[0] - b[0]);
        const exact = points.find(([seconds]) => seconds === d);
        if (exact) return exact[1];
        const lower = [...points].reverse().find(([seconds]) => seconds < d);
        const upper = points.find(([seconds]) => seconds > d);
        if (!lower || !upper) throw new Error('Для этой длительности нет тарифа');
        const interpolated = lower[1] + ((d - lower[0]) / (upper[0] - lower[0])) * (upper[1] - lower[1]);
        const precision = Math.max(0, Math.min(4, Math.round(safeNumber(billing.roundDigits, 1))));
        const factor = 10 ** precision;
        return Math.round((interpolated + Number.EPSILON) * factor) / factor;
      }
      case 'fixed_generation':
        return safeNumber(billing.units);
      case 'manual_required': {
        const units = safeNumber(manualUnits, 0);
        if (!(units > 0)) throw new Error('Для этой модели тариф пока не внесён. Укажите расход токенов за выбранную генерацию.');
        return units;
      }
      default:
        throw new Error('Неизвестный тип биллинга: ' + billing.type);
    }
  }

  function calculateSelection(pricing, settings, modelId, variantId, duration, manualUnits, inputLengths) {
    const model = pricing.models.find(m => m.id === modelId);
    if (!model) throw new Error('Модель не найдена');
    const selected = model.variants.find(v => v.id === variantId);
    if (!selected && String(variantId).startsWith('cli-')) throw Error('Для этой позиции нужен локальный снимок Dreamina');
    if (!selected && model.provider==='syntex') throw Error('Для этого режима SYNTX нет цены');
    const variant = selected || model.variants[0];
    const tariffKey = `${model.id}::${variant.id}`;
    const storedTariff = settings.manualTokenTariffs?.[tariffKey];
    const normalizedDuration = safeNumber(duration, 5);
    const inherited = variant.alias && settings.manualTokenTariffs?.[model.id+'::'+variant.alias];
    const rateOverride = storedTariff ?? (model.provider==='syntex' ? inherited : null);
    const manualTokensPerSecond = Math.max(0, safeNumber(typeof rateOverride === 'object' ? rateOverride?.unitsPerSecond : rateOverride, 0));
    // A formerly manual SYNTX entry may now have a published quote.
    const savedUnits = model.provider==='syntex' && variant.catalog
      ? settings.syntexManualUnits?.[tariffKey+'::'+normalizedDuration] : undefined;
    const manualDurationUnits = Math.max(0, safeNumber(storedTariff?.unitsByDuration?.[String(normalizedDuration)]
      ?? inherited?.unitsByDuration?.[String(normalizedDuration)] ?? savedUnits, 0));
    if (manualDurationUnits > 0) {
      const unitRub = unitPriceRub(model.provider, settings, pricing);
      return {
        model,
        variant,
        duration: normalizedDuration,
        units: manualDurationUnits,
        unitRub,
        rub: manualDurationUnits * unitRub,
        usd: null,
        manualUnits: safeNumber(manualUnits, 0),
        pricingMode: 'manual_duration_override'
      };
    }
    if ((variant.catalog || variant.billing.type === 'manual_required' || variant.billing.cli || variant.billing.localQuote) && manualTokensPerSecond > 0) {
      const units = manualTokensPerSecond * normalizedDuration;
      const unitRub = unitPriceRub(model.provider, settings, pricing);
      const rub = units * unitRub;
      return {
        model,
        variant,
        duration: normalizedDuration,
        units,
        unitRub,
        rub,
        usd: null,
        manualUnits: safeNumber(manualUnits, 0),
        pricingMode: 'manual_tokens_per_second',
        manualTokensPerSecond
      };
    }
    const quote = variant.billing.cli ? variant.billing : variant.billing.localQuote;
    let units, quoteNote = '', quoteStatus = '';
    if (variant.catalog) {
      const c = variant.catalog;
      units = billableUnits(variant.billing, normalizedDuration, manualUnits);
      const measured = c.samples[variant.billing.type==='fixed_generation' ? 1 : normalizedDuration];
      const expectedInput = c.matchInput ? normalizedDuration : variant.inputSeconds;
      const refs = inputLengths?.length ? inputLengths : (expectedInput ? [expectedInput] : []);
      if (model.provider==='syntex' && (!Array.isArray(refs) || refs.length>c.maxRefs ||
          !refs.every(n=>Number.isInteger(n) && n>0) || refs.reduce((a,b)=>a+b,0)!==expectedInput)) {
        throw Error('Длина исходного видео не совпадает с выбранным тарифом SYNTX');
      }
      const exact = Boolean(measured && measured.join('+') === refs.join('+'));
      quoteStatus = exact ? 'exact' : 'estimate';
      if (c.provided) {
        quoteStatus = exact ? 'provided' : 'estimate';
        quoteNote = (exact ? 'Цена пользователя' : 'Пропорционально цене пользователя за '+c.anchor+' с')+
          ' · '+c.provided.split('-').reverse().join('.')+' · без дополнительной скидки';
      } else if (model.provider==='syntex') {
        const date = (c.previousDates?.[normalizedDuration] || c.checked).split('-').reverse().join('.');
        quoteNote = (exact ? 'Оценка SYNTX' : 'По формуле SYNTX')+' · '+date;
      } else quoteNote = (exact ? 'Оценка ' : 'По формуле · ') + (model.provider === 'kling' ? 'Kling' : 'Dreamina · 16:9') +
        ' · 18.12.2026' + (c.promo ? ' · акция' : '') + (c.id==='30v' ? ' · ставка в руководстве отличается' : '');
    } else if (quote && quote.type !== 'manual_required') {
      const exact = quote.confirmedDurations.includes(normalizedDuration);
      const failed = quote.failedDurations.includes(normalizedDuration);
      if (!Number.isInteger(normalizedDuration) || normalizedDuration < quote.durationRange.min || normalizedDuration > quote.durationRange.max) {
        throw Error('Длительность вне диапазона выбранного тарифа');
      }
      try {
        if (!exact && (failed || quote.confirmedDurations.some(d=>quote.unitsByDuration[d]===0))) throw Error('Цена неизвестна для этой длительности');
        units = billableUnits(quote, normalizedDuration, manualUnits);
        quoteStatus = exact ? 'exact' : 'estimate';
        const date = quote.quoteDates[normalizedDuration]?.slice(0,10);
        quoteNote = exact ? (failed ? 'Прошлая оценка' : 'Оценка') + ' Dreamina · ' + date :
          'Расчётная цена · интерполяция между оценками Dreamina';
        if (quote.estimatedInput) quoteNote = 'Расчётная цена по суммарной длине входных видео и результата';
        if (quote.published) {
          quoteStatus = 'estimate';
          quoteNote = 'Базовая ставка Dreamina · ' + (quote.tariffDate || '15.12.2026');
          if (quote.estimatedInput) quoteNote += ' · расчёт по сумме входных секунд';
        }
        quoteNote += ' · 16:9 · 1 результат';
      } catch (e) {
        if (variant.billing.cli) throw e;
        units = billableUnits(variant.billing, duration, manualUnits);
        quoteNote = 'Цена CLI неизвестна · прежний тариф';
      }
    } else units = billableUnits(variant.billing, duration, manualUnits);
    const unitRub = unitPriceRub(model.provider, settings, pricing);
    const rub = units * unitRub;
    const usd = readPackage(model.provider, settings, pricing).currency === 'RUB' ? null : rub / rates(settings).effectiveUsdRub;
    const calculationNote = variant.billing.estimatedDurations?.includes(normalizedDuration)
      ? (variant.billing.estimatedNote || 'Предварительная цена: точный тариф для 3–4 секунд пока не указан.')
      : Array.isArray(variant.billing.confirmedDurations) && !variant.billing.confirmedDurations.includes(normalizedDuration)
        ? 'Расчётная цена: интерполяция между контрольными длительностями.'
        : '';
    const notes = quoteNote || [calculationNote, variant.billing.pricingNote].filter(Boolean).join(' ');
    return { model, variant, duration: normalizedDuration, units, unitRub, rub, usd, manualUnits: safeNumber(manualUnits, 0), pricingMode: 'provider_units', ...(quoteStatus ? {quoteStatus} : {}), ...(notes ? {calculationNote: notes} : {}) };
  }

  function calculateProject(items, meta = {}, actualItems = []) {
    const costOnly = meta.costOnly === true;
    const normalized = (costOnly ? [] : items).map(item => ({
      ...item,
      qty: Math.max(1, Math.round(safeNumber(item.qty, 1))),
      generationsPerVideo: Math.max(1, Math.min(30, Math.round(safeNumber(item.generationsPerVideo ?? item.extraQty, 1)))),
      rub: Math.max(0, safeNumber(item.rub, 0))
    }));

    const base = normalized.reduce((sum, item) => sum + item.rub * item.qty, 0);
    const plannedGenerations = normalized.reduce((sum, item) => sum + item.qty, 0);
    const extraGenerations = normalized.reduce((sum, item) => sum + item.qty * (item.generationsPerVideo - 1), 0);
    const totalGenerations = normalized.reduce((sum, item) => sum + item.qty * item.generationsPerVideo, 0);
    const reserve = normalized.reduce((sum, item) => sum + item.rub * item.qty * (item.generationsPerVideo - 1), 0);

    const includeImages = Boolean(meta.includeImages);
    const plannedImages = includeImages && !costOnly ? Math.max(0, Math.round(safeNumber(meta.plannedImages, 0))) : 0;
    const actualImages = includeImages ? Math.max(0, Math.round(safeNumber(meta.actualImages, 0))) : 0;
    const imageUnitRub = Math.max(0, safeNumber(meta.imageUnitRub, 5));
    const plannedImageCost = plannedImages * imageUnitRub;
    const actualImageCost = actualImages * imageUnitRub;

    const videoEstimate = base + reserve;
    const estimateCost = videoEstimate + plannedImageCost;
    const readyVideos = plannedGenerations;
    const laborPerVideoRub = Math.max(0, safeNumber(meta.laborPerVideoRub, 250));
    const laborCost = readyVideos * laborPerVideoRub;
    const calculatedPrice = estimateCost + laborCost;
    // Legacy custom quotes may use rounding. New fixed fees are the entire agreed amount.
    const priceMode = ['fixed','custom'].includes(meta.priceMode) ? meta.priceMode : 'calculated';
    const customQuotedPrice = Math.max(0, safeNumber(meta.customQuotedPrice, 0));
    const hasPrice = !costOnly && (priceMode !== 'fixed' || customQuotedPrice > 0);
    const priceBeforeRounding = priceMode === 'fixed' || (priceMode === 'custom' && customQuotedPrice > 0) ? customQuotedPrice : calculatedPrice;
    const priceRounding = priceMode !== 'fixed' && ['up', 'down'].includes(meta.priceRounding) ? meta.priceRounding : 'none';
    const quotedPrice = !hasPrice ? null : priceRounding === 'up'
      ? Math.ceil(priceBeforeRounding / 100) * 100
      : priceRounding === 'down'
        ? Math.floor(priceBeforeRounding / 100) * 100
        : priceBeforeRounding;

    const actualVideoCost = actualItems.reduce((sum, item) => sum + Math.max(0, safeNumber(item.rub, 0)), 0);
    const actualVideoGenerations = actualItems.length;
    const actualCost = actualVideoCost + actualImageCost;
    const variance = costOnly ? null : actualCost - estimateCost;
    const actualProfit = hasPrice ? quotedPrice - actualCost : null;

    return {
      costOnly, hasPrice,
      base,
      reserve,
      videoEstimate,
      estimateCost,
      plannedGenerations,
      extraGenerations,
      totalGenerations,
      includeImages,
      plannedImages,
      actualImages,
      imageUnitRub,
      plannedImageCost,
      actualImageCost,
      readyVideos,
      laborPerVideoRub,
      laborCost,
      calculatedPrice,
      priceMode,
      customQuotedPrice,
      priceBeforeRounding,
      priceRounding,
      quotedPrice,
      actualVideoCost,
      actualVideoGenerations,
      actualCost,
      variance,
      plannedProfit: hasPrice ? quotedPrice - estimateCost : null,
      actualProfit
    };
  }

  function aggregateComparisons(items, estimate, compareItem) {
    const source = Array.isArray(items) ? items : [];
    let rub = 0;
    let units = 0;
    let compared = 0;
    let missing = 0;

    source.forEach(item => {
      const quantity = estimate
        ? Math.max(1, safeNumber(item.qty, 1)) * Math.max(1, safeNumber(item.generationsPerVideo, 1))
        : 1;
      const result = compareItem(item, quantity);
      if (!result || result.error) {
        missing += 1;
        return;
      }
      rub += Math.max(0, safeNumber(result.rub, 0));
      units += Math.max(0, safeNumber(result.units, 0));
      compared += 1;
    });

    return { rub, units, compared, missing, total: source.length };
  }

  window.AIVideoCalculator = { DEFAULT_FX, rates, marketPair, packageKeys, readPackage, writePackage, normalizeFinance, packageCost, financeSnapshot, repeatSnapshot, repriceProject, safeNumber, unitPriceRub, billableUnits, calculateSelection, calculateProject, aggregateComparisons };
})();
