(function () {
  'use strict';

  const STORAGE_KEY = 'ai-video-calc-v2-settings';
  const calc = window.AIVideoCalculator;
  const packageProviders = ['kling','syntex','dreamina'];
  const dirtyForms = new Set();
  let rateRequest = 0;
  let tariffQueue = Promise.resolve();
  const BUILTIN_PROVIDER_IDS = ['kling', 'syntex', 'dreamina'];
  const RETIRED_PROVIDER_ID = 'dreamina-plus';
  const KLING_PACKAGE_PRESETS = {
    'standard-monthly': { price: 8.80, units: 660 },
    'pro-monthly': { price: 32.56, units: 3000 },
    'premier-monthly': { price: 80.96, units: 8000 },
    'ultra-monthly': { price: 159.99, units: 26000 },
    'standard-first-month': { price: 6.99, units: 660 },
    'pro-first-month': { price: 25.99, units: 3000 },
    'premier-first-month': { price: 64.99, units: 8000 },
    'ultra-first-month': { price: 127.99, units: 26000 },
    'standard-yearly': { price: 79.20, units: 7920 },
    'pro-yearly': { price: 293.04, units: 36000 },
    'premier-yearly': { price: 728.64, units: 96000 },
    'ultra-yearly': { price: 1429.99, units: 312000 }
  };
  const SYNTEX_PACKAGE_PRESETS = {
    'basic-monthly': { price: 890, units: 260 },
    'pro-monthly': { price: 1690, units: 680 },
    'vip-monthly': { price: 3990, units: 1700 },
    'elite-monthly': { price: 5990, units: 2600 },
    'ultra-elite-monthly': { price: 11990, units: 3000 },
    'basic-yearly': { price: 9072, units: 3120 },
    'pro-yearly': { price: 17232, units: 8160 },
    'vip-yearly': { price: 40692, units: 20400 },
    'elite-yearly': { price: 61092, units: 31200 },
    'ultra-elite-yearly': { price: 122292, units: 36000 }
  };
  const DREAMINA_PACKAGE_PRESETS = {
    'individual-se': { price:169, units:1575, currency:'SEK' },
    'basic-monthly': { price:15, units:1575 },
    'standard-monthly': { price:36, units:3885 },
    'advanced-monthly': { price:79, units:8645 }
  };
  const PACKAGE_CATALOG_VERSION = '2026-12-18-native';
  let pricing = null;
  let basePricing = null;
  let pricingSource = '—';
  let currentProvider = 'kling';
  let projects = [];
  let activeProjectId = '';
  let projectItems = [];
  let actualItems = [];
  let projectMeta = defaultProjectMeta();
  let actualDraft = { provider: 'kling', modelId: '', variantId: '', duration: 5, manualUnits: '' };
  let projectDialogMode = 'create';
  let cloudConfigured = false;
  let cloudSession = null;
  let projectAccess = true;
  const projectSyncTimers = new Map();
  const projectMutationVersions = new Map();
  const projectSaveChains = new Map();
  let projectLibraryEpoch = 0;
  let cloudProjectSyncSequence = 0;
  let tariffSyncTimer = null;
  let lastCloudProjectSyncAt = 0;
  let foregroundSyncPromise = null;
  let readyForRefresh = false;

  let settings = {
    displayCurrency: 'RUB',
    ...calc.normalizeFinance(),
    dreaminaPackageCatalogVersion: PACKAGE_CATALOG_VERSION,
    packageCatalogVersion: PACKAGE_CATALOG_VERSION,
    syntexManualUnits: {},
    manualTokenTariffs: {},
    customTariffs: [],
    sharedTariffsUpdatedAt: '',
    lastProjectModelByProvider: { kling: 'kling-30' },
    lastCalculatorModelByProvider: { kling: 'kling-30' },
    lastProjectSelectionByProvider: {},
    lastCalculatorSelectionByProvider: {},
    lastProjectProvider: 'kling',
    lastCalculatorProvider: 'kling',
    lastActualProvider: 'kling',
    lastActualSelectionByProvider: {},
    lastPricingCheck: ''
  };

  const $ = id => document.getElementById(id);
  const fmtMoney = n => window.AIVideoPreferences.formatMoney(n, settings);
  const fmtUnitMoney = n => window.AIVideoPreferences.formatMoney(n, settings, 6);
  const fmtUsd = n => Number(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
  const fmtNum = (n, d = 2) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: d });
  const removeIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5.5 5.5 18.5 18.5M18.5 5.5 5.5 18.5"/></svg>';
  const calculationNoteMarkup = note => note ? `<span>${esc(note)}</span>` : '';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function defaultProjectMeta() {
    return {
      laborPerVideoRub: 250,
      priceMode: 'calculated',
      customQuotedPrice: 0,
      priceRounding: 'none',
      showWorkPrice: false,
      includeImages: false,
      plannedImages: 0,
      actualImages: 0,
      imageUnitRub: 5
    };
  }

  function loadLocal() {
    let oldSettings = {};
    try {
      const savedV2 = localStorage.getItem(STORAGE_KEY);
      oldSettings = JSON.parse(savedV2 || '{}') || {};
      if (!savedV2) {
        const legacy = JSON.parse(localStorage.getItem('ai-price-calculator-user-data') || localStorage.getItem('video-cost-calculator-v05') || 'null');
        if (legacy && typeof legacy === 'object') {
          oldSettings = {
            usdRub: Number(legacy.usdRub) || settings.usdRub,
            klingPackageUsd: Number(legacy.tariffs?.klingUsd) || settings.klingPackageUsd,
            klingPackageCredits: Number(legacy.tariffs?.klingTokens) || settings.klingPackageCredits,
            syntexPackageRub: Number(legacy.tariffs?.syntexRub) || settings.syntexPackageRub,
            syntexPackageTokens: Number(legacy.tariffs?.syntexTokens) || settings.syntexPackageTokens
          };
        }
      }
      mergeTariffSettings(oldSettings);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      if (!settings.syntexManualUnits || typeof settings.syntexManualUnits !== 'object') settings.syntexManualUnits = {};
      if (!settings.manualTokenTariffs || typeof settings.manualTokenTariffs !== 'object') settings.manualTokenTariffs = {};
      if (!Array.isArray(settings.customTariffs)) settings.customTariffs = [];
      // Сохраняем значения, введённые в предыдущем формате (₽/сек), в эквиваленте токенов.
      if (settings.manualRubTariffs && typeof settings.manualRubTariffs === 'object') {
        const tokenRub = calc.packageCost(calc.readPackage('syntex',settings), settings).unitRub;
        Object.entries(settings.manualRubTariffs).forEach(([key, value]) => {
          if (settings.manualTokenTariffs[key] || !(tokenRub > 0)) return;
          const rubPerSecond = Number(typeof value === 'object' ? value.pricePerSecond : value);
          if (!(rubPerSecond > 0)) return;
          const sourceDuration = Number(typeof value === 'object' ? value.sourceDuration : 1) || 1;
          settings.manualTokenTariffs[key] = {
            unitsPerSecond: rubPerSecond / tokenRub,
            sourceDuration,
            sourceUnits: (rubPerSecond / tokenRub) * sourceDuration,
            updatedAt: new Date().toISOString()
          };
        });
      }
      if (!settings.lastProjectModelByProvider || typeof settings.lastProjectModelByProvider !== 'object') settings.lastProjectModelByProvider = { kling: 'kling-30' };
      if (!settings.lastCalculatorModelByProvider || typeof settings.lastCalculatorModelByProvider !== 'object') settings.lastCalculatorModelByProvider = { kling: 'kling-30' };
      if (!settings.lastProjectSelectionByProvider || typeof settings.lastProjectSelectionByProvider !== 'object') settings.lastProjectSelectionByProvider = {};
      if (!settings.lastCalculatorSelectionByProvider || typeof settings.lastCalculatorSelectionByProvider !== 'object') settings.lastCalculatorSelectionByProvider = {};
    } catch (_) {}

    window.AIVideoProjectStore.setScope('guest');
    const library = window.AIVideoProjectStore.load(defaultProjectMeta());
    projects = library.projects;
    activeProjectId = '';
    loadActiveProjectState();

    projectItems = projectItems.map(item => ({
      ...item,
      qty: Math.max(1, Math.round(Number(item.qty) || 1)),
      generationsPerVideo: Math.max(1, Math.min(30, Math.round(Number(item.generationsPerVideo ?? item.extraQty) || 1)))
    }));
    projectItems.forEach(item => { delete item.extraQty; });

    delete projectMeta.retryPercent;
    delete projectMeta.retryGenerations;
    delete projectMeta.deliverableVideos;
    projectMeta.laborPerVideoRub = Math.max(0, calc.safeNumber(projectMeta.laborPerVideoRub,250));
    projectMeta.priceMode = ['fixed','custom'].includes(projectMeta.priceMode) ? projectMeta.priceMode : 'calculated';
    projectMeta.customQuotedPrice = Math.max(0, Number(projectMeta.customQuotedPrice) || 0);
    projectMeta.priceRounding = ['none', 'up', 'down'].includes(projectMeta.priceRounding) ? projectMeta.priceRounding : 'none';
    projectMeta.showWorkPrice = Boolean(projectMeta.showWorkPrice);
    projectMeta.includeImages = Boolean(projectMeta.includeImages);
    projectMeta.plannedImages = Math.max(0, Math.round(Number(projectMeta.plannedImages) || 0));
    projectMeta.actualImages = Math.max(0, Math.round(Number(projectMeta.actualImages) || 0));
    projectMeta.imageUnitRub = Math.max(0, calc.safeNumber(projectMeta.imageUnitRub,5));

    actualItems = actualItems.map(item => ({
      ...item,
      rub: Math.max(0, Number(item.rub) || 0),
      duration: Math.max(0, Number(item.duration) || 0),
      units: Math.max(0, Number(item.units) || 0)
    }));

    if ('retryPercent' in settings) delete settings.retryPercent;
    if ('retryGenerations' in settings) delete settings.retryGenerations;
  }

  function saveDeviceSettings() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  }

  function saveLocal({ touchProject = true, syncProject = true } = {}) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      const project = activeProject();
      syncActiveProjectState(touchProject);
      if (touchProject && project) {
        projectMutationVersions.set(project.id, (projectMutationVersions.get(project.id) || 0) + 1);
      }
      window.AIVideoProjectStore.save(projects, activeProjectId);
      if (syncProject) scheduleActiveProjectSync();
    } catch (e) {
      if (studio) alert('Не удалось сохранить данные на устройстве. Не закрывайте страницу. Экспортируйте копию через «Тарифы → Данные».');
    }
  }

  function sharedTariffs() {
    return {
      ...Object.fromEntries(Object.keys(calc.DEFAULT_FX).map(key => [key, settings[key]])),
      financeVersion: 1,
      ...Object.fromEntries(packageProviders.flatMap(id=>['Price','Currency'].map(suffix=>{const key=id+'Package'+suffix;return [key,settings[key]]}))),
      klingPackageUsd: settings.klingPackageUsd,
      klingPackageCredits: settings.klingPackageCredits,
      klingPackagePreset: settings.klingPackagePreset,
      syntexPackageRub: settings.syntexPackageRub,
      syntexPackageTokens: settings.syntexPackageTokens,
      syntexPackagePreset: settings.syntexPackagePreset,
      dreaminaPackageUsd: settings.dreaminaPackageUsd,
      dreaminaPackageTokens: settings.dreaminaPackageTokens,
      dreaminaPackagePreset: settings.dreaminaPackagePreset,
      dreaminaPackageCatalogVersion: settings.dreaminaPackageCatalogVersion,
      packageCatalogVersion: settings.packageCatalogVersion,
      manualTokenTariffs: settings.manualTokenTariffs,
      syntexManualUnits: settings.syntexManualUnits,
      customTariffs: settings.customTariffs
    };
  }

  function saveTariffSettings() {
    normalizePackageSettings();
    settings.sharedTariffsUpdatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    if (!cloudSession) return;
    clearTimeout(tariffSyncTimer);
    tariffSyncTimer = setTimeout(() => synchronizeCloudTariffs(), 650);
  }

  function applySharedTariffs(value, updatedAt) {
    mergeTariffSettings(value || {}, true);
    settings.sharedTariffsUpdatedAt = updatedAt || settings.sharedTariffsUpdatedAt || '';
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    if (basePricing) rebuildPricingWithCustomServices();
  }

  function normalizePackageSettings(incoming = settings) {
    // Migrate the incoming record on its own. Old backups have no native currency fields.
    const normalized = calc.normalizeFinance(incoming);
    for (const id of packageProviders) {
      const keys = calc.packageKeys(id);
      if (incoming !== settings && ![keys.legacy,keys.price,keys.units].some(k => k in incoming)) continue;
      const pack = calc.readPackage(id, normalized);
      const presets = packageUi(id).presets;
      const matches = p => p && p.price === pack.price && p.units === pack.units && presetCurrency(id,p) === pack.currency;
      if (pack.preset !== 'custom' && !matches(presets[pack.preset])) {
        pack.preset = Object.keys(presets).find(k => matches(presets[k])) || 'custom';
      }
      calc.writePackage(settings,id,pack);
    }
    settings.financeVersion = 1;
    settings.dreaminaPackageCatalogVersion = PACKAGE_CATALOG_VERSION;
    settings.packageCatalogVersion = PACKAGE_CATALOG_VERSION;
  }

  function mergeTariffSettings(incoming, fromCloud = false) {
    const old = settings;
    const allowed = Object.keys(sharedTariffs());
    const patch = fromCloud ? Object.fromEntries(allowed.filter(k => Object.hasOwn(incoming,k)).map(k => [k,incoming[k]])) : incoming;
    settings = {...old, ...patch};
    // An old client can upload a rounded equivalent. Keep native fields if already migrated.
    const legacy = !incoming.financeVersion;
    if (legacy && fromCloud && old.financeSynced) {
      for (const k of [...Object.keys(calc.DEFAULT_FX),...packageProviders.flatMap(id=>Object.values(calc.packageKeys(id)))]) settings[k]=old[k];
    } else {
      const keepLocalQuote = fromCloud && !incoming.manualRate && !old.manualRate &&
        Date.parse(old.rateUpdatedAt || '') > (Date.parse(incoming.rateUpdatedAt || '') || 0);
      if (keepLocalQuote) {
        for (const k of ['usdRub','usdSek','rateDate','rateSource','rateUpdatedAt']) settings[k]=old[k];
      } else if (legacy && incoming.usdRub) {
        Object.assign(settings, {usdRub:incoming.usdRub,usdSek:calc.DEFAULT_FX.usdSek,manualRate:false,
          rateDate:'',rateUpdatedAt:'',rateSource:'legacy'});
      }
      normalizePackageSettings(incoming);
    }
    Object.assign(settings,window.AIVideoPreferences.normalize(settings));
    normalizePackageSettings();
    if (!Array.isArray(settings.customTariffs)) settings.customTariffs = [];
    if (!settings.manualTokenTariffs || typeof settings.manualTokenTariffs !== 'object') settings.manualTokenTariffs = {};
    if (!settings.syntexManualUnits || typeof settings.syntexManualUnits !== 'object') settings.syntexManualUnits = {};
  }

  function makeCustomId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function retiredExpense(item) {
    return item?.provider === RETIRED_PROVIDER_ID || String(item?.modelId || '').startsWith('dreamina-plus-') ||
      Array.isArray(settings.customTariffs) && settings.customTariffs.some(row=>row?.providerId===item?.provider && retiredTariff(row));
  }

  function retiredTariff(row) {
    return row?.appearance==='plus' || [row?.key,row?.providerId,row?.portableProviderKey].includes(RETIRED_PROVIDER_ID) || /^dreamina\s*plus$/i.test(row?.providerName || row?.name || '');
  }

  function rebuildPricingWithCustomServices() {
    if (!basePricing) return;
    pricing = JSON.parse(JSON.stringify(basePricing));
    const rows = Array.isArray(settings.customTariffs) ? settings.customTariffs.filter(row=>!retiredTariff(row)) : [];
    const groups = new Map();
    rows.forEach(row => {
      if (!row?.providerId || !row?.modelId || !row?.variantId || Object.hasOwn(pricing.providers,row.providerId) || ['__proto__','constructor','prototype'].includes(row.providerId)) return;
      if (!groups.has(row.providerId)) groups.set(row.providerId, []);
      groups.get(row.providerId).push(row);
    });

    groups.forEach((providerRows, providerId) => {
      const first = providerRows[0];
      const tokenRub = Math.max(0, Number(first.tokenRub) || 0);
      pricing.providers[providerId] = {
        name: first.providerName || 'Свой сервис',
        unit: 'tokens',
        custom: true,
        appearance: first.appearance || 'custom',
        unitPriceRub: tokenRub,
        package: { price: first.tokenPrice || tokenRub, currency: first.tokenCurrency || 'RUB', units: 1 },
        status: 'manual',
        sourceNote: 'Пользовательский сервис и тариф.'
      };
      const modelGroups = new Map();
      providerRows.forEach(row => {
        if (!modelGroups.has(row.modelId)) modelGroups.set(row.modelId, []);
        modelGroups.get(row.modelId).push(row);
      });
      modelGroups.forEach((modelRows, modelId) => {
        pricing.models.push({
          id: modelId,
          provider: providerId,
          name: modelRows[0].modelName || 'Своя модель',
          custom: true,
          status: 'manual',
          variants: modelRows.map(row => ({
            id: row.variantId,
            label: row.variantName || 'Свой режим',
            resolution: '—',
            audio: '—',
            custom: true,
            status: 'manual',
            note: `Пользовательский тариф: ${fmtNum(row.sourceUnits, 4)} токенов за ${fmtNum(row.sourceDuration, 2)} сек.`,
            billing: row.billing && typeof row.billing === 'object'
              ? JSON.parse(JSON.stringify(row.billing))
              : {
                  type: 'rate_per_second',
                  unitsPerSecond: Math.max(0, Number(row.unitsPerSecond) || 0),
                  durationRange: { min: 1, max: 600, step: 1 },
                  roundDigits: 4
                }
          }))
        });
      });
    });

    if (!availableProviderIds().includes(currentProvider)) currentProvider = 'kling';
    renderCustomProviderTabs();
    studio?.catalog();
  }

  function synchronizeCloudTariffs() {
    const epoch = projectLibraryEpoch;
    tariffQueue = tariffQueue.then(() => syncTariffsNow(epoch));
    return tariffQueue;
  }

  async function syncTariffsNow(epoch) {
    if (!cloudSession || epoch !== projectLibraryEpoch) return;
    try {
      const pricingBefore = JSON.stringify(sharedTariffs());
      const remote = await window.AIVideoCloud.loadSettings();
      if (!cloudSession || epoch !== projectLibraryEpoch) return;
      const localTime = Date.parse(settings.sharedTariffsUpdatedAt) || 0;
      const remoteTime = Date.parse(remote?.updatedAt) || 0;
      const upgrading = remote && !remote.settings.financeVersion;
      if (remote && (remoteTime > localTime || (remoteTime === localTime && upgrading))) {
        applySharedTariffs(remote.settings, remote.updatedAt);
      }
      if (!remote || localTime > remoteTime || upgrading) {
        const revision = settings.sharedTariffsUpdatedAt;
        const stamp = upgrading ? new Date(Math.max(Date.now(),remoteTime+1,localTime+1)).toISOString() : revision || new Date().toISOString();
        const saved = await window.AIVideoCloud.saveSettings(sharedTariffs(), stamp, remote?.updatedAt || null);
        if (!cloudSession || epoch !== projectLibraryEpoch || settings.sharedTariffsUpdatedAt !== revision) return;
        if (saved.conflict) applySharedTariffs(saved.settings, saved.updatedAt);
        else settings.sharedTariffsUpdatedAt = saved.updatedAt;
      }
      settings.financeSynced = true;
      finishSaveStatus('Настройки сохранены в облаке.');
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      hydrateSettings();
      refreshProviderAccess();
      renderHeadlineRate();
      renderManualTariffEditor();
      renderTariffReference();
      renderManualUnits();
      renderResult();
      if (pricingBefore !== JSON.stringify(sharedTariffs())) renderUnitPrices();
      refreshDisplayAmounts();
      if ($('manualTariffMessage')) $('manualTariffMessage').textContent = 'Тарифы синхронизированы с вашим облаком и доступны на других устройствах.';
    } catch (_) {
      finishSaveStatus('Сохранено локально. Облако пока недоступно.');
    }
  }

  function renderDisplayPreferences() {
    const preferences = window.AIVideoPreferences.normalize(settings);
    document.querySelectorAll('[data-display-currency]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.displayCurrency === preferences.displayCurrency));
    });
    const validRate = Number.isFinite(Number(settings.usdRub)) && Number(settings.usdRub) > 0;
    $('displayCurrencyHint').textContent = preferences.displayCurrency === 'USD'
      ? validRate ? 'Суммы в долларах по курсу сверху. Валюта полей ввода указана рядом с ними.' : 'Для долларов укажите положительный курс USD / RUB в тарифах.'
      : 'Расчёты сохраняются в рублях. Валюта полей ввода указана рядом с ними.';
  }

  function refreshDisplayAmounts() {
    // Display changes never recalculate, normalize, save or synchronize a project.
    renderDisplayPreferences();
    if (!pricing) return;
    renderResult();
    renderUnitPrices();
    renderProjectHistory();
    studio?.catalog();
    if (!activeProject()) return;
    document.querySelectorAll('#projectList .project-editor').forEach(row => {
      const item = projectItems.find(item => item.id === row.dataset.id);
      if (item) updateProjectLineResult(row, item);
    });
    renderActualDraftResult();
    document.querySelectorAll('#actualList .actual-item').forEach(row => {
      const item = actualItems.find(item => item.id === row.dataset.id);
      const amount = row.querySelector('.actual-cost > strong');
      if (item && amount) amount.textContent = fmtMoney(item.rub);
      row.querySelector('.syntex-comparison')?.classList.add('hidden');
      row.querySelector('.syntex-compare')?.setAttribute('aria-expanded', 'false');
    });
    renderTotals();
    renderCompletedOverview();
  }

  function changeDisplayCurrency(currency) {
    settings.displayCurrency = window.AIVideoPreferences.normalize({ displayCurrency: currency }).displayCurrency;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    refreshDisplayAmounts();
  }

  function activeProject() {
    return projects.find(project => project.id === activeProjectId && !project.deletedAt) || null;
  }

  function loadActiveProjectState() {
    const project = activeProject();
    if (!project) {
      activeProjectId = '';
      projectItems = [];
      actualItems = [];
      projectMeta = defaultProjectMeta();
      return;
    }
    projectItems = JSON.parse(JSON.stringify(project.items || []));
    actualItems = JSON.parse(JSON.stringify(project.actualItems || []));
    projectMeta = { ...defaultProjectMeta(), ...(project.meta || {}) };
    projectMeta.showWorkPrice = Boolean(projectMeta.showWorkPrice);
  }

  function syncActiveProjectState(touch = true) {
    const project = activeProject();
    if (!project) return;
    project.items = JSON.parse(JSON.stringify(projectItems));
    project.actualItems = JSON.parse(JSON.stringify(actualItems));
    project.meta = JSON.parse(JSON.stringify(projectMeta));
    if (touch) project.updatedAt = new Date().toISOString();
  }

  let studio;
  const offerOpen = () => Date.now() < Date.parse('2026-12-22T08:00:00Z');
  function bindStudio() {
    studio = window.AIVideoWorkspace?.({
      esc, removeIcon, offerOpen, money:fmtMoney, num:fmtNum, calc, unitMoney:fmtUnitMoney,
      data:()=>pricing, settings:()=>settings, projects:()=>projects.filter(p=>!p.deletedAt),
      providers:visibleProviderIds, retiredExpense, project:activeProject, records:()=>actualItems, lines:()=>projectItems,
      epoch:()=>projectLibraryEpoch, view:setView, create:createNewProject, open:openSavedProject,
      calculate, equivalent:syntexEquivalent, durations:tariffDurationsForVariant, durationLabel,
      selection:side=>side==='calc'
        ? {model:currentModel(),variant:currentVariant(), duration:currentDuration()}
        : {model:actualModelForDraft(),variant:actualVariantForDraft(),duration:actualDraft.duration},
      choose(model,v,d) {
        settings.lastCalculatorSelectionByProvider[model.provider]={modelId:model.id,variantId:v.id,duration:d,inputs:studio.inputs('calc',v)};
        setProvider(model.provider);rememberCalculatorSelection();saveDeviceSettings();
      },
      draft(item) {
        actualDraft={provider:item.provider,modelId:item.modelId,variantId:item.variantId,
          duration:item.duration,manualUnits:item.manualUnits || ''};
        renderActualDraft();
      },
      commitRecords(){saveLocal();renderActualList();renderTotals();}
    });
  }

  function freshVariant(model,id) {
    if (!model) return;
    const v=model?.variants.find(x=>x.id===id);
    if(v?.catalog?.promo && !offerOpen())return model.variants.find(x=>x.id===v.id.replace(/-offer$/,'')) || model.variants[0];
    if(!v?.archive || settings.manualTokenTariffs?.[model.id+'::'+id]) return v || model?.variants[0];
    return model.variants.find(x=>x.id===v.replacement)||model.variants[0];
  }

  async function init() {
    loadLocal();
    releaseOrientationLock();
    actualDraft.provider = settings.lastActualProvider || 'kling';
    bind();
    bindStudio();
    setView(viewFromLocation(), false);
    hydrateSettings();
    renderHeadlineRate();

    const loaded = await window.AIVideoPricing.loadPricing(false);
    basePricing = await window.AIVideoPricing.localPricing(loaded.data);
    rebuildPricingWithCustomServices();
    pricingSource = loaded.source;
    renderDataStatus(loaded.warning);
    renderManualTariffEditor();
    renderTariffReference();
    setProvider(availableProviderIds().includes(settings.lastCalculatorProvider) ? settings.lastCalculatorProvider : 'kling', false);
    await initCloudAccess();
    readyForRefresh = true;
    renderProject();

    if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.origin !== 'http://127.0.0.1:8416') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // При открытии пытаемся освежить курс. Если сеть недоступна, остаётся последнее сохранённое значение.
    refreshRate(true);
    setInterval(() => { if (!document.hidden) refreshRate(true); }, 60 * 60 * 1000);
  }

  function releaseOrientationLock() {
    try {
      window.screen?.orientation?.unlock?.();
    } catch (_) {
      // Некоторые браузеры разрешают управление ориентацией только в полноэкранном режиме.
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      releaseOrientationLock();
      refreshProjectsOnForeground();
    }
  });
  window.addEventListener('pageshow', () => refreshProjectsOnForeground());

  function viewFromLocation() {
    const hash = String(location.hash || '').replace('#', '').toLowerCase();
    if (hash === 'projects' || hash === 'actualexpenses') return 'projects';
    if (hash === 'tariffs' || hash === 'settings') return 'tariffs';
    return 'calculator';
  }

  function setView(view, updateHash = true, keepSelection = false) {
    const allowed = ['calculator', 'projects', 'tariffs'];
    const next = allowed.includes(view) ? view : 'calculator';
    // The library opens as a dashboard. A workspace remains open only after the
    // user explicitly selects a project in this visit to the Projects section.
    if (next === 'projects' && activeProject() && !keepSelection) {
      syncActiveProjectState(false);
      activeProjectId = '';
      projectItems = [];
      actualItems = [];
      projectMeta = defaultProjectMeta();
      window.AIVideoProjectStore.save(projects, activeProjectId);
      renderProject();
    }
    document.querySelectorAll('.view-panel').forEach(panel => panel.classList.toggle('hidden', panel.dataset.view !== next));
    document.querySelectorAll('.app-tab').forEach(button => {
      const active = button.dataset.appView === next;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    document.querySelector('.app')?.setAttribute('data-active-view', next);
    studio?.navigate(next);
    if (updateHash) {
      const nextHash = next === 'calculator' ? '' : '#' + next;
      if (location.hash !== nextHash) history.replaceState(null, '', location.pathname + location.search + nextHash);
    }
  }

  function bind() {
    document.querySelectorAll('[data-display-currency]').forEach(button => button.addEventListener('click', () => changeDisplayCurrency(button.dataset.displayCurrency)));
    document.querySelectorAll('.app-tab').forEach(button => button.addEventListener('click', () => setView(button.dataset.appView)));
    window.addEventListener('hashchange', () => setView(viewFromLocation(), false));
    window.addEventListener('online', async () => {
      if (!readyForRefresh) return;
      lastFxAttempt = 0;
      await synchronizeCloudProjects();
      await synchronizeCloudTariffs();
      refreshRate(true);
      renderProject();
    });
    document.querySelectorAll('.provider-tab').forEach(btn => btn.addEventListener('click', () => setProvider(btn.dataset.provider)));
    $('modelSelect').addEventListener('change', () => {
      const retainedDuration = currentDuration();
      settings.lastCalculatorModelByProvider[currentProvider] = $('modelSelect').value;
      renderVariants(); renderDuration(retainedDuration); renderManualUnits(); renderResult();
      rememberCalculatorSelection();
      saveDeviceSettings();
    });
    $('variantSelect').addEventListener('change', () => {
      const retainedDuration = currentDuration();
      renderDuration(retainedDuration); renderManualUnits(); renderResult(); rememberCalculatorSelection(); saveDeviceSettings();
    });
    for (const [prefix, id] of [['calc','variantSelect'],['actual','actualVariant']]) {
      $(prefix+'Ref').addEventListener('change', event => {
        $(id).value = event.target.value;
        $(id).dispatchEvent(new Event('change'));
      });
    }
    $('calculatorDiscount').addEventListener('change', event => {
      $('variantSelect').value = flashDiscountVariant(currentVariant().id, event.target.checked);
      renderResult(); rememberCalculatorSelection(); saveDeviceSettings();
    });
    $('durationRange').addEventListener('input', () => { $('durationNumber').value = $('durationRange').value; renderManualUnits(); renderResult(); rememberCalculatorSelection(); saveDeviceSettings(); });
    $('durationNumber').addEventListener('input', () => { $('durationRange').value = $('durationNumber').value; renderManualUnits(); renderResult(); rememberCalculatorSelection(); saveDeviceSettings(); });
    $('durationNumber').addEventListener('change',()=>{ $('durationNumber').value=$('durationRange').value; });
    $('manualUnits').addEventListener('input', () => { setStoredManualUnits($('manualUnits').value); renderResult(); });
    $('compareCalculatorSyntex').addEventListener('click', () => toggleSyntexComparison(
      $('compareCalculatorSyntex'),
      $('calculatorSyntexComparison'),
      () => syntexComparison(currentModel()?.id, currentVariant()?.id, currentDuration(), 1, getStoredManualUnits(), studio?.inputs('calc',currentVariant()))
    ));

    $('createProject').addEventListener('click', createNewProject);
    $('newProjectFromWorkspace').addEventListener('click', createNewProject);
    $('closeProject').addEventListener('click', closeActiveProject);
    $('renameProject').addEventListener('click', () => openProjectNameDialog('rename'));
    $('completeProject').addEventListener('click', toggleProjectCompletion);
    $('projectNameForm').addEventListener('submit', saveProjectName);
    $('cancelProjectName').addEventListener('click', closeProjectNameDialog);
    $('projectNameDialog').addEventListener('cancel', event => { event.preventDefault(); closeProjectNameDialog(); });
    $('authForm').addEventListener('submit', signInToProjects);
    $('authSignOut').addEventListener('click', signOutOfProjects);
    $('ownerAccessToggle').addEventListener('click', toggleOwnerAccessPanel);
    $('addProjectLine').addEventListener('click', () => { projectItems.push(defaultProjectItem()); saveLocal(); renderProject(); });
    $('costOnly').addEventListener('change', () => {
      if (activeProject()?.status !== 'active') return;
      projectMeta.costOnly = $('costOnly').checked;
      saveLocal();
      renderProject();
    });
    $('includeActualImages').addEventListener('change', () => {
      $('includeImages').checked = $('includeActualImages').checked;
      $('includeImages').dispatchEvent(new Event('change'));
    });
    $('actualImageUnitRub').addEventListener('input', () => {
      $('imageUnitRub').value = $('actualImageUnitRub').value;
      $('imageUnitRub').dispatchEvent(new Event('input'));
    });
    $('calculateWorkPrice').addEventListener('click', () => {
      projectMeta.showWorkPrice = true;
      $('calculateWorkPrice').hidden = true;
      saveLocal();
      renderTotals();
    });
    $('compareEstimateSyntex').addEventListener('click', () => toggleSyntexComparison(
      $('compareEstimateSyntex'), $('estimateSyntexComparison'), () => syntexItemsComparison(comparisonProjectItems(true), true)
    ));
    $('compareActualSyntex').addEventListener('click', () => toggleSyntexComparison(
      $('compareActualSyntex'), $('actualSyntexComparison'), () => syntexItemsComparison(comparisonProjectItems(false), false)
    ));

    ['laborPerVideoRub', 'plannedImages', 'actualImages', 'imageUnitRub', 'customQuotedPrice'].forEach(id => {
      $(id).addEventListener('input', () => {
        if (id === 'laborPerVideoRub') projectMeta.laborPerVideoRub = Math.max(0, Number($(id).value) || 0);
        if (id === 'plannedImages') projectMeta.plannedImages = Math.max(0, Math.round(Number($(id).value) || 0));
        if (id === 'actualImages') projectMeta.actualImages = Math.max(0, Math.round(Number($(id).value) || 0));
        if (id === 'imageUnitRub') projectMeta.imageUnitRub = Math.max(0, Number($(id).value) || 0);
        if (id === 'customQuotedPrice') {
          projectMeta.customQuotedPrice = Math.max(0, Number($(id).value) || 0);
          projectMeta.showWorkPrice = true;
          if (projectMeta.priceMode==='custom') {
            projectMeta.priceMode='fixed';
            $('roundingField').hidden=true;
            $('paymentHint').textContent='Вся оплата от заказчика. Генерации и изображения вычитаются из этой суммы.';
          }
        }
        saveLocal();
        renderTotals();
      });
    });
    document.querySelectorAll('input[name="priceMode"]').forEach(input => input.addEventListener('change', () => {
      projectMeta.priceMode = input.value === 'fixed' ? 'fixed' : 'calculated';
      projectMeta.showWorkPrice = true;
      saveLocal();
      renderProjectMeta();
      renderTotals();
    }));
    $('priceRounding').addEventListener('change', () => {
      projectMeta.priceRounding = ['up', 'down'].includes($('priceRounding').value) ? $('priceRounding').value : 'none';
      saveLocal();
      renderTotals();
    });
    $('includeImages').addEventListener('change', () => {
      projectMeta.includeImages = $('includeImages').checked;
      saveLocal();
      renderProjectMeta();
      renderTotals();
    });

    $('actualProvider').addEventListener('change', () => {
      actualDraft.provider = $('actualProvider').value;
      actualDraft.modelId = '';
      actualDraft.variantId = '';
      actualDraft.manualUnits = '';
      renderActualDraft();
    });
    $('actualModel').addEventListener('change', () => {
      actualDraft.modelId = $('actualModel').value;
      actualDraft.variantId = '';
      actualDraft.manualUnits = '';
      renderActualDraft();
    });
    $('actualVariant').addEventListener('change', () => {
      actualDraft.variantId = $('actualVariant').value;
      actualDraft.manualUnits = '';
      renderActualDraft();
    });
    $('actualDiscount').addEventListener('change', event => {
      actualDraft.variantId = flashDiscountVariant(actualDraft.variantId, event.target.checked);
      renderActualDraft();
      settings.lastActualSelectionByProvider ||= {};
      settings.lastActualSelectionByProvider[actualDraft.provider] = {modelId: actualDraft.modelId, variantId: actualDraft.variantId, duration: actualDraft.duration};
      saveDeviceSettings();
    });
    $('actualDurationRange').addEventListener('input', () => {
      actualDraft.duration = durationFromSlider($('actualDurationRange'));
      $('actualDurationValue').textContent = `${actualDraft.duration} сек`;
      actualDraft.manualUnits = '';
      syncActualManualFromStored();
      renderActualDraftResult();
    });
    $('actualManualUnits').addEventListener('input', () => {
      const n = Number(String($('actualManualUnits').value).replace(',', '.'));
      actualDraft.manualUnits = n > 0 ? n : '';
      renderActualDraftResult();
    });
    $('addActualGeneration').addEventListener('click', addActualGeneration);
    ['actualProvider', 'actualModel', 'actualVariant', 'actualDurationRange'].forEach(id => {
      $(id).addEventListener(id === 'actualDurationRange' ? 'input' : 'change', () => {
        settings.lastActualProvider = actualDraft.provider;
        settings.lastActualSelectionByProvider ||= {};
        settings.lastActualSelectionByProvider[actualDraft.provider] = {
          modelId: actualDraft.modelId, variantId: actualDraft.variantId, duration: actualDraft.duration, inputs:studio?.inputs('actual',actualVariantForDraft())||[]
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      });
    });

    bindFinances();

    $('refreshPricing').addEventListener('click', refreshPricing);
    $('manualTariffProvider').addEventListener('change', () => renderManualTariffModels());
    $('manualTariffModel').addEventListener('change', () => renderManualTariffVariants());
    $('manualTariffVariant').addEventListener('change', () => renderManualTariffDuration());
    $('manualTariffDuration').addEventListener('change', () => {
      const model = manualTariffModel();
      const variant = manualTariffVariant();
      const duration = Number($('manualTariffDuration').value);
      const units = model && variant ? manualTokenTariffFor(model.id, variant.id, duration) : 0;
      $('manualTariffTokens').value = units > 0 ? units : '';
    });
    $('saveManualTariff').addEventListener('click', saveManualTokenTariff);
    $('resetManualTariffs').addEventListener('click', resetManualTokenTariffs);
    $('saveCustomServiceTariff').addEventListener('click', saveCustomServiceTariff);
    $('refreshRate').addEventListener('click', () => refreshRate(false));
    $('quickRefreshRate').addEventListener('click', () => refreshRate(false));
    $('exportData').addEventListener('click', exportData);
    $('importData').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', importData);
    $('exportTariffs').addEventListener('click', exportTariffs);
    $('importTariffs').addEventListener('click', () => $('importTariffsFile').click());
    $('importTariffsFile').addEventListener('change', importTariffs);
    $('resetData').addEventListener('click', resetData);
  }

  function packageUi(id) {
    const keys = calc.packageKeys(id);
    return { presetId:keys.preset, priceId:keys.legacy, unitsId:keys.units, currencyId:keys.currency,
      saveId:'save'+id[0].toUpperCase()+id.slice(1)+'Settings', statusId:id+'SaveStatus',
      presets:{kling:KLING_PACKAGE_PRESETS,syntex:SYNTEX_PACKAGE_PRESETS,dreamina:DREAMINA_PACKAGE_PRESETS}[id] };
  }

  function presetCurrency(id,preset) {
    return preset?.currency || (id==='syntex' ? 'RUB' : 'USD');
  }

  function packageName(id,pack) {
    const name=pricing?.providers?.[id]?.name || id;
    if (!packageProviders.includes(id)) return name+' · свой тариф';
    if (id==='dreamina' && pack.preset==='individual-se') return 'Dreamina Individual Basic · Швеция';
    const option=Array.from($(packageUi(id).presetId)?.options || []).find(o=>o.value===pack.preset);
    const group=option?.parentElement?.label;
    return name+' · '+(option?.textContent?.split(' · ')[0] || pack.preset)+(group?' · '+group:'');
  }

  function finishSaveStatus(message) {
    for (const id of ['currency', ...packageProviders]) {
      const node = $(id === 'currency' ? 'currencySaveStatus' : packageUi(id).statusId);
      if (node?.textContent?.includes('Синхронизация с облаком')) node.textContent = message;
    }
  }

  function setPackageSaveStatus(provider, message, state = '') {
    const node = $(provider === 'currency' ? 'currencySaveStatus' : packageUi(provider).statusId);
    if (!node) return;
    node.textContent = message;
    node.className = 'tiny package-save-status'+(state ? ' is-'+state : '');
  }

  const fixed = (n,d) => Number(n).toLocaleString('ru-RU',{minimumFractionDigits:d,maximumFractionDigits:d});
  const asRub = n => fixed(n,2)+' ₽';
  const markupLabel = fx => fx.markupMode==='none' ? 'Без надбавки' : '+'+fmtNum(fx.markupValue,8)+(fx.markupMode==='fixed'?' ₽/$':'%');
  const rateSources = {exchange:'ExchangeRate-API', cbr:'ЦБ РФ через cbr-xml-daily', manual:'Введено вручную', legacy:'Сохранённый USD/RUB и резервный USD/SEK', reserve:'Резервная пара ExchangeRate-API'};
  const dateTime = v => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}) : 'нет даты';

  function readFxFields() {
    const markupMode = $('markupMode').value;
    const markupValue = markupMode === 'none' ? 0 : $('markupValue').value === '' ? NaN : Number($('markupValue').value);
    const usdRub = Number($('usdRub').value), usdSek = Number($('usdSek').value);
    if (![usdRub,usdSek].every(n=>Number.isFinite(n) && n>0)) throw Error('Оба курса должны быть больше нуля.');
    if (!Number.isFinite(markupValue) || markupValue<0) throw Error('Введите неотрицательную надбавку.');
    return {usdRub,usdSek,markupMode,markupValue};
  }

  function renderFx() {
    const mode = $('markupMode').value || settings.markupMode;
    $('markupField').classList.toggle('hidden',mode==='none');
    $('markupLabel').textContent=mode==='fixed'?'Надбавка к 1 USD, ₽':'Надбавка, %';
    try {
      const fx=calc.rates(dirtyForms.has('currency')?readFxFields():settings);
      $('effectiveRate').textContent=fixed(fx.effectiveUsdRub,4)+' ₽';
      $('markupSummary').textContent=markupLabel(fx)+(dirtyForms.has('currency')?' · предпросмотр':'');
    } catch { $('effectiveRate').textContent='—'; $('markupSummary').textContent='Проверьте значения'; }
    $('rateSource').textContent=rateSources[settings.rateSource] || 'Сохранённые курсы';
    $('rateUpdatedAt').textContent=dateTime(settings.rateUpdatedAt || settings.rateDate);
    $('quoteDate').textContent=settings.rateDate && settings.rateSource!=='manual' ? ' · Котировка '+dateTime(settings.rateDate) : '';
    if (!dirtyForms.has('currency')) $('autoRate').checked=!settings.manualRate;
  }

  function packageFields(provider) {
    const ui=packageUi(provider);
    return {price:Number($(ui.priceId).value),units:Number($(ui.unitsId).value),
      currency:$(ui.currencyId).value,preset:$(ui.presetId).value};
  }

  function renderPackagePreview(provider) {
    const isDraft=dirtyForms.has(provider);
    const pack=isDraft?packageFields(provider):calc.readPackage(provider,settings,pricing);
    const box=$(provider+'PackageTotal');
    try {
      const cost=calc.packageCost(pack,settings);
      box.textContent=(isDraft?'Предпросмотр · ':'')+(pack.currency==='RUB'?'Без надбавки · ':fixed(cost.packageUsd,6)+' USD · ')+asRub(cost.packageRub);
      $(provider+'UnitPrice').textContent=settings.displayCurrency==='USD'?fmtUnitMoney(cost.unitRub):fixed(cost.unitRub,6)+' ₽';
    } catch {
      box.textContent='Укажите цену и количество кредитов.';
      $(provider+'UnitPrice').textContent='—';
    }
  }

  function selectPackagePreset(provider) {
    const ui=packageUi(provider);
    const preset=ui.presets[$(ui.presetId).value];
    if (preset) {
      $(ui.priceId).value=preset.price;
      $(ui.unitsId).value=preset.units;
      $(ui.currencyId).value=presetCurrency(provider,preset);
    }
    dirtyForms.add(provider);
    renderPackagePreview(provider);
    setPackageSaveStatus(provider,preset?'Нажмите «Сохранить», чтобы применить пакет.':'Введите цену и количество, затем сохраните.','dirty');
  }

  function bindFinances() {
    for (const id of ['usdRub','usdSek','markupMode','markupValue']) {
      $(id).addEventListener(id==='markupMode'?'change':'input',()=>{
        dirtyForms.add('currency');
        rateRequest++;
        if(id==='usdRub'||id==='usdSek') $('autoRate').checked=false;
        if(id==='markupMode' && $('markupMode').value!=='none' && $('markupValue').value==='') $('markupValue').value=0;
        const manual=!$('autoRate').checked;
        renderFx();
        $('autoRate').checked=!manual;
        setPackageSaveStatus('currency','Нажмите «Сохранить», чтобы применить изменения.','dirty');
      });
    }
    $('autoRate').addEventListener('change',()=>{
      rateRequest++;
      dirtyForms.add('currency');
      setPackageSaveStatus('currency','Нажмите «Сохранить», чтобы применить режим курса.','dirty');
    });
    $('saveCurrencySettings').addEventListener('click',()=>savePackageSettings('currency'));
    for (const provider of packageProviders) {
      const ui=packageUi(provider);
      $(ui.presetId).addEventListener('change',()=>selectPackagePreset(provider));
      for (const id of [ui.priceId,ui.unitsId,ui.currencyId]) {
        $(id).addEventListener(id===ui.currencyId?'change':'input',()=>{
          $(ui.presetId).value='custom';
          dirtyForms.add(provider);
          renderPackagePreview(provider);
          setPackageSaveStatus(provider,'Изменение ещё не сохранено.','dirty');
        });
      }
      $(ui.saveId).addEventListener('click',()=>savePackageSettings(provider));
    }
    $('repriceProject').addEventListener('click',openReprice);
    $('repriceProvider').addEventListener('change',fillRepricePackages);
    $('repricePlan').addEventListener('change',previewReprice);
    $('repriceScope').addEventListener('change',previewReprice);
    $('closeReprice').addEventListener('click',()=>$('repriceDialog').close());
    $('confirmReprice').addEventListener('click',confirmReprice);
  }

  function savePackageSettings(provider) {
    let getRates=false;
    try {
      if (provider==='currency') {
        const input=readFxFields(), manual=!$('autoRate').checked;
        const changed=input.usdRub!==settings.usdRub || input.usdSek!==settings.usdSek;
        const candidate={...settings,...input,manualRate:manual};
        calc.rates(candidate);
        if (changed || (manual && !settings.manualRate)) {
          Object.assign(candidate,{rateSource:'manual',rateDate:'',rateUpdatedAt:new Date().toISOString()});
        }
        getRates=!manual && (settings.manualRate || changed);
        settings=calc.normalizeFinance(candidate);
        $('rateStatus').textContent=manual?'Автообновление отключено.':'';
        rateRequest++;
      } else {
        const pack=packageFields(provider);
        if (!Number.isInteger(pack.units) || pack.units<1) throw Error('Количество кредитов должно быть целым и больше нуля.');
        if (provider==='dreamina' && pack.currency==='USD' && pack.price===11 && pack.units===3885) {
          throw Error('Этот пакет устарел. Выберите Individual Basic или укажите актуальную цену.');
        }
        calc.writePackage(settings,provider,pack);
      }
      dirtyForms.delete(provider);
      saveTariffSettings();
      renderHeadlineRate();
      refreshDisplayAmounts();
      setPackageSaveStatus(provider,cloudSession?'Сохранено. Синхронизация с облаком…':'Сохранено на этом устройстве.','saved');
      if (getRates) refreshRate(false);
    } catch (e) { setPackageSaveStatus(provider,e.message,'error'); }
  }

  function hydrateSettings() {
    renderDisplayPreferences();
    if (!dirtyForms.has('currency')) {
      for (const id of ['usdRub','usdSek','markupMode','markupValue']) $(id).value=settings[id];
      $('autoRate').checked=!settings.manualRate;
    }
    for (const id of packageProviders) {
      if (dirtyForms.has(id)) continue;
      const ui=packageUi(id),p=calc.readPackage(id,settings,pricing);
      $(ui.presetId).value=ui.presets[p.preset]?p.preset:'custom';
      $(ui.priceId).value=p.price;
      $(ui.unitsId).value=p.units;
      $(ui.currencyId).value=p.currency;
    }
    renderFx();
  }

  function isLocalDevelopment() {
    return ['localhost', '127.0.0.1'].includes(location.hostname) || location.protocol === 'file:';
  }

  async function initCloudAccess() {
    try {
      const state = await window.AIVideoCloud.init(session => {
        cloudSession = session;
        projectAccess = true;
        switchProjectLibrary(session ? 'owner' : 'guest');
        renderAuthState();
        renderProject();
      });
      cloudConfigured = state.configured;
      cloudSession = state.session;
      projectAccess = true;
      switchProjectLibrary(cloudSession ? 'owner' : 'guest');
      if (cloudSession) {
        await synchronizeCloudProjects();
        await synchronizeCloudTariffs();
      }
    } catch (error) {
      cloudConfigured = window.AIVideoCloud.isConfigured();
      cloudSession = null;
      projectAccess = true;
      switchProjectLibrary('guest');
      $('authError').textContent = 'Не удалось подключить личные проекты: ' + error.message;
    }
    renderAuthState();
  }

  function renderAuthState() {
    renderDisplayPreferences();
    const localMode = !cloudConfigured && isLocalDevelopment();
    $('authLoading').classList.add('hidden');
    $('authForm').classList.toggle('hidden', !cloudConfigured || Boolean(cloudSession));
    $('authAccount').classList.toggle('hidden', !cloudSession);
    $('authSetup').classList.toggle('hidden', cloudConfigured || Boolean(cloudSession));
    $('projectPrivateContent').classList.toggle('hidden', !projectAccess);
    $('createProject').classList.toggle('hidden', !projectAccess);
    $('ownerAccessToggle').classList.toggle('connected', Boolean(cloudSession));
    $('ownerAccessToggle').setAttribute('aria-label', cloudSession ? 'Открыть состояние облачной синхронизации' : 'Открыть вход владельца');

    if (localMode) {
      $('authSetup').querySelector('strong').textContent = 'Локальный режим разработки';
      $('authSetup').querySelector('span').textContent = 'История доступна только в этом браузере. После подключения Supabase на GitHub потребуется вход владельца.';
    }
    if (cloudSession) {
      $('authAccountEmail').textContent = cloudSession.user.email;
    }
    refreshProviderAccess();
    renderTariffReference();
  }

  function toggleOwnerAccessPanel() {
    const panel = $('ownerAccessPanel');
    const opening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !opening);
    $('ownerAccessToggle').setAttribute('aria-expanded', String(opening));
    if (opening && !cloudSession && !$('authForm').classList.contains('hidden')) {
      $('authEmail').focus();
    }
  }

  async function signInToProjects(event) {
    event.preventDefault();
    const button = $('authSubmit');
    $('authError').classList.add('hidden');
    button.disabled = true;
    button.textContent = 'Входим…';
    try {
      cloudSession = await window.AIVideoCloud.signIn($('authEmail').value, $('authPassword').value);
      projectAccess = true;
      switchProjectLibrary('owner');
      $('authPassword').value = '';
      renderAuthState();
      await synchronizeCloudProjects();
      await synchronizeCloudTariffs();
      renderProject();
    } catch (error) {
      $('authError').textContent = error.message;
      $('authError').classList.remove('hidden');
    } finally {
      button.disabled = false;
      button.textContent = 'Войти';
    }
  }

  async function signOutOfProjects() {
    $('syncStatus').textContent = 'Завершаем сессию…';
    await window.AIVideoCloud.signOut();
    cloudSession = null;
    projectAccess = true;
    switchProjectLibrary('guest');
    renderAuthState();
    renderProject();
  }

  function switchProjectLibrary(scope) {
    if (window.AIVideoProjectStore.getScope() === scope) return;
    projectLibraryEpoch += 1;
    if(studio)$('completeProject').disabled=false;
    clearTimeout(tariffSyncTimer);
    if ($('repriceDialog')?.open) $('repriceDialog').close();
    projectSyncTimers.forEach(timerId => clearTimeout(timerId));
    projectSyncTimers.clear();
    projectMutationVersions.clear();
    projectSaveChains.clear();
    window.AIVideoProjectStore.setScope(scope);
    const library = window.AIVideoProjectStore.load(defaultProjectMeta());
    projects = library.projects;
    activeProjectId = '';
    loadActiveProjectState();
    actualDraft = { provider: settings.lastActualProvider || 'kling', modelId: '', variantId: '', duration: 5, manualUnits: '' };
  }

  async function synchronizeCloudProjects() {
    if (!cloudSession) return;
    const syncSequence = ++cloudProjectSyncSequence;
    const syncEpoch = projectLibraryEpoch;
    $('syncStatus').textContent = 'Синхронизация…';
    try {
      syncActiveProjectState(false);
      const localSnapshot = JSON.parse(JSON.stringify(projects));
      const startRevisions = Object.fromEntries(localSnapshot.map(project => [project.id, projectMutationVersions.get(project.id) || 0]));
      const merged = await window.AIVideoCloud.synchronize(localSnapshot);
      if (syncSequence !== cloudProjectSyncSequence || syncEpoch !== projectLibraryEpoch) return;
      const normalizedMerged = merged.map(project => window.AIVideoProjectStore.normalizeProject(project, defaultProjectMeta()));
      const currentRevisions = Object.fromEntries(projects.map(project => [project.id, projectMutationVersions.get(project.id) || 0]));
      projects = window.AIVideoProjectStore.reconcileCloudProjects(projects, normalizedMerged, startRevisions, currentRevisions);
      if (activeProjectId && !projects.some(project => project.id === activeProjectId && !project.deletedAt)) {
        activeProjectId = '';
      }
      loadActiveProjectState();
      window.AIVideoProjectStore.save(projects, activeProjectId);
      lastCloudProjectSyncAt = Date.now();
      $('syncStatus').textContent = `Синхронизировано ${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
    } catch (error) {
      $('syncStatus').textContent = 'Offline: изменения сохранены локально';
    }
  }

  function refreshProjectsOnForeground() {
    // pageshow may arrive during the initial guest → owner transition.
    // init() requests rates once the active profile and its settings are ready.
    if (!readyForRefresh || document.hidden || foregroundSyncPromise) return;
    if (!cloudSession || Date.now() - lastCloudProjectSyncAt < 1500) return refreshRate(true);
    foregroundSyncPromise = synchronizeCloudProjects()
      .then(() => synchronizeCloudTariffs()).then(() => renderProject())
      .finally(() => { foregroundSyncPromise = null; refreshRate(true); });
  }

  function scheduleActiveProjectSync() {
    if (!cloudSession || !activeProject()) return;
    clearTimeout(projectSyncTimers.get(activeProjectId));
    $('syncStatus').textContent = 'Есть несинхронизированные изменения…';
    const pendingProject = JSON.parse(JSON.stringify(activeProject()));
    const pendingRevision = projectMutationVersions.get(pendingProject.id) || 0;
    const pendingEpoch = projectLibraryEpoch;
    const timerId = setTimeout(() => {
      if (projectSyncTimers.get(pendingProject.id) === timerId) projectSyncTimers.delete(pendingProject.id);
      const previousSave = projectSaveChains.get(pendingProject.id) || Promise.resolve();
      const saveTask = previousSave.catch(() => {}).then(async () => {
        if (!cloudSession || pendingEpoch !== projectLibraryEpoch) return;
        try {
          const saved = await window.AIVideoCloud.saveProject(pendingProject);
          if (pendingEpoch !== projectLibraryEpoch) return;
          const localAdvanced = (projectMutationVersions.get(pendingProject.id) || 0) !== pendingRevision;
          const remoteWon = window.AIVideoProjectStore.cloudProjectResponseWins(pendingProject, saved);
          if (!localAdvanced && (saved?.deletedAt || remoteWon)) {
            projects = projects.map(project => project.id === saved.id ? saved : project);
            loadActiveProjectState();
            window.AIVideoProjectStore.save(projects, activeProjectId);
            renderProject();
          }
          if (!localAdvanced && !projectSyncTimers.has(pendingProject.id)) {
            $('syncStatus').textContent = `Синхронизировано ${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
          }
        } catch (_) {
          if (pendingEpoch === projectLibraryEpoch) $('syncStatus').textContent = 'Offline: изменения сохранены локально';
        }
      });
      projectSaveChains.set(pendingProject.id, saveTask);
      saveTask.finally(() => {
        if (projectSaveChains.get(pendingProject.id) === saveTask) projectSaveChains.delete(pendingProject.id);
      });
    }, 700);
    projectSyncTimers.set(pendingProject.id, timerId);
  }

  function renderHeadlineRate() {
    if ($('headlineRate')) $('headlineRate').textContent = `1 $ = ${fmtNum(calc.rates(settings).effectiveUsdRub, 4)} ₽`;
    renderDisplayPreferences();
    renderFx();
  }

  function canUseProvider(provider) {
    return provider !== RETIRED_PROVIDER_ID && pricing?.providers?.[provider]?.appearance !== 'plus';
  }

  function customProviderIds() {
    return Object.keys(pricing?.providers || {}).filter(id => pricing.providers[id]?.custom && modelsForProvider(id).length);
  }

  function availableProviderIds() {
    const builtIn = BUILTIN_PROVIDER_IDS.filter(id => pricing?.providers?.[id] && canUseProvider(id));
    return [...builtIn, ...customProviderIds().filter(id => !builtIn.includes(id))];
  }

  function visibleProviderIds() {
    return availableProviderIds();
  }

  function safeProvider(provider) {
    return visibleProviderIds().includes(provider) ? provider : 'kling';
  }

  function renderCustomProviderTabs() {
    const container = $('customProviderTabs');
    if (!container || !pricing) return;
    const ids = customProviderIds();
    container.classList.toggle('hidden', !ids.length);
    container.innerHTML = ids.map(id => {
      const provider = pricing.providers[id];
      return `<button class="provider-tab ${id === currentProvider ? 'active' : ''}" type="button" data-provider="${esc(id)}"><span>${esc(provider.name)}</span><small>Свой сервис</small></button>`;
    }).join('');
    container.querySelectorAll('.provider-tab').forEach(button => button.addEventListener('click', () => setProvider(button.dataset.provider)));
  }

  function refreshProviderAccess() {
    if (!pricing) return;
    renderCustomProviderTabs();
    studio?.catalog();
    if (!visibleProviderIds().includes(currentProvider)) setProvider('kling', false);

    if ($('actualProvider')) {
      actualDraft.provider = safeProvider(actualDraft.provider);
      $('actualProvider').innerHTML = providerOptions(actualDraft.provider);
      if (projectAccess && activeProject()) renderActualDraft();
    }
    document.querySelectorAll('#projectList .project-editor').forEach(row => {
      const item = projectItems.find(item => item.id === row.dataset.id);
      const select = row.querySelector('.project-provider');
      if (item && select) select.innerHTML = providerOptions(item.provider);
    });
    if ($('manualTariffProvider')) {
      const previous = $('manualTariffProvider').value;
      const selected = safeProvider(previous || 'syntex');
      $('manualTariffProvider').innerHTML = providerOptions(selected);
      if (previous !== selected) renderManualTariffModels();
    }
  }

  function modelsForProvider(provider) {
    if (!canUseProvider(provider)) return [];
    return pricing.models.filter(model => model.provider === provider);
  }

  function providerOptions(selected) {
    return availableProviderIds()
      .map(id => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(pricing.providers[id].name)}</option>`)
      .join('');
  }

  function savedCalculatorSelection(provider) {
    const saved = settings.lastCalculatorSelectionByProvider?.[provider]
      || settings.lastProjectSelectionByProvider?.[provider]
      || {};
    return {
      modelId: saved.modelId || settings.lastCalculatorModelByProvider?.[provider] || (provider === 'kling' ? 'kling-30' : ''),
      variantId: saved.variantId || '',
      inputs: saved.inputs || [], duration: Number(saved.duration) || 5
    };
  }

  function rememberCalculatorSelection() {
    const model = currentModel();
    const variant = currentVariant();
    if (!model || !variant) return;
    settings.lastCalculatorModelByProvider[model.provider] = model.id;
    const selection = {
      modelId: model.id,
      variantId: variant.id,
      inputs: studio?.inputs('calc',variant) || [], duration: currentDuration()
    };
    settings.lastCalculatorSelectionByProvider[model.provider] = selection;
    settings.lastProjectSelectionByProvider[model.provider] = { ...selection };
    settings.lastProjectProvider = model.provider;
  }

  function setProvider(provider, persist = true) {
    provider = safeProvider(provider);
    currentProvider = provider;
    if (persist) {
      settings.lastCalculatorProvider = provider;
      settings.lastProjectProvider = provider;
      saveDeviceSettings();
    }
    document.querySelectorAll('.provider-tab').forEach(button => button.classList.toggle('active', button.dataset.provider === provider));
    renderModels();
  }

  function renderModels() {
    const models = modelsForProvider(currentProvider);
    const saved = savedCalculatorSelection(currentProvider);
    const selected = models.find(model => model.id === saved.modelId) || models[0];
    $('modelSelect').innerHTML = models.map(model => `<option value="${esc(model.id)}" ${model.id === selected?.id ? 'selected' : ''}>${esc(model.name)}</option>`).join('');
    const fresh = freshVariant(selected,saved.variantId);
    studio?.restore('calc',saved.inputs,fresh);
    renderVariants(fresh?.id);
    renderDuration(saved.duration);
    renderManualUnits();
    renderResult();
  }

  function currentModel() {
    return pricing.models.find(model => model.id === $('modelSelect').value) || modelsForProvider(currentProvider)[0];
  }

  function currentVariant() {
    const model = currentModel();
    return model?.variants.find(variant => variant.id === $('variantSelect').value) || model?.variants[0];
  }

  function isFlashVideoVariant(model, variant) {
    return /^dreamina-seedance-25-flash$/.test(model?.id || '') && /^omni-reference-video-(480p|720p)(-full)?$/.test(variant?.id || '');
  }

  function flashDiscountVariant(variantId, discounted) {
    const base = String(variantId || '').replace(/-full$/, '');
    return discounted ? base : `${base}-full`;
  }

  function updateFlashDiscount(fieldId, inputId, model, variant) {
    const visible = !variant?.archive && isFlashVideoVariant(model, variant);
    $(fieldId).classList.toggle('hidden', !visible);
    $(inputId).checked = visible && !variant.id.endsWith('-full');
  }

  function referenceOptions(model, selected) {
    if (!selected?.inputSeconds) return '';
    return model.variants.filter(v => v.inputSeconds && v.mode === selected.mode && v.resolution === selected.resolution)
      .sort((a,b) => a.inputSeconds-b.inputSeconds)
      .map(v => `<option value="${esc(v.id)}" ${v.id === selected.id ? 'selected' : ''}>${v.inputSeconds} с${v.billing.estimatedInput ? ' · расчёт' : ''}</option>`).join('');
  }

  function variantOptions(model, selected) {
    return model.variants.map(v => {
      const video = Boolean(v.inputSeconds);
      const show = video && (v.inputSeconds === (selected.inputSeconds || 5) ||
        !model.variants.some(x => x.mode === v.mode && x.resolution === v.resolution && x.inputSeconds === (selected.inputSeconds || 5)) && v.inputSeconds === 5);
      const hide = (v.catalog?.promo && !offerOpen() && v.id !== selected.id) || (v.archive && v.id !== selected.id && !settings.manualTokenTariffs?.[model.id+'::'+v.id]) || (video && !show) || (isFlashVideoVariant(model,v) && !v.id.endsWith('-full')) ||
        (v.billing.localQuote && v.id !== selected.id);
      const label = video ? (v.mode || 'Omni · видео')+' · '+(v.catalog?.quality || v.resolution) : v.label;
      return `<option value="${esc(v.id)}" ${hide ? 'hidden' : ''} ${v.id === selected.id ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }

  function setReferenceOptions(prefix, model, selected) {
    const options = referenceOptions(model, selected);
    $(prefix+'RefField').classList.toggle('hidden', !options);
    $(prefix+'Ref').innerHTML = options;
  }

  function renderVariants(preferredVariantId = '') {
    const model = currentModel();
    if (!model) return;
    const selected = model.variants.find(variant => variant.id === preferredVariantId) || model.variants[0];
    $('variantSelect').innerHTML = variantOptions(model, selected);
    $('variantField').classList.toggle('hidden', model.variants.length === 1 && /^(Стандартный режим|Hailuo MiniMax|Pika|Topaz AI 2\.5|Lip Sync|Act-One|Аватар)$/.test(model.variants[0].label));
  }

  function durationLabel(variant) {
    if (variant.billing.type==='fixed_generation') return 'Длительность для учёта, с · цена за запрос';
    if (variant.catalog?.audioInput) return 'Длительность аудио, с';
    if (variant.catalog?.matchInput) return 'Длительность исходного видео, с';
    if (variant.catalog?.extend) return 'Добавить к исходному видео, с';
    return 'Длительность результата, с';
  }

  function initialDurationForVariant(variant, preferred = 5) {
    const billing = variant?.billing || {};
    if (Array.isArray(billing.allowedDurations) && billing.allowedDurations.length) {
      const values = billing.allowedDurations.map(Number).filter(Number.isFinite);
      const target = Number(preferred);
      if (!values.length) return 5;
      if (!Number.isFinite(target)) return values[0];
      return values.reduce((closest, value) => Math.abs(value - target) < Math.abs(closest - target) ? value : closest, values[0]);
    }
    const range = billing.durationRange || { min: 1, max: 60, step: 1 };
    return Math.min(Number(range.max), Math.max(Number(range.min), Number(preferred) || 5));
  }

  function configureDurationSlider(input, output, variant, preferred = 5) {
    const billing = variant?.billing || {};
    const next = initialDurationForVariant(variant, preferred);
    if (Array.isArray(billing.allowedDurations) && billing.allowedDurations.length) {
      const values = billing.allowedDurations.map(Number);
      const index = Math.max(0, values.indexOf(Number(next)));
      input.min = 0;
      input.max = Math.max(0, values.length - 1);
      input.step = 1;
      input.value = index;
      input.dataset.values = JSON.stringify(values);
      if (output) output.textContent = `${values[index]} сек`;
      return values[index];
    }
    const range = billing.durationRange || { min: 1, max: 60, step: 1 };
    input.min = range.min;
    input.max = range.max;
    input.step = range.step;
    input.value = next;
    delete input.dataset.values;
    if (output) output.textContent = `${next} сек`;
    return next;
  }

  function durationFromSlider(input) {
    if (input.dataset.values) {
      try {
        const values = JSON.parse(input.dataset.values);
        return Number(values[Math.max(0, Math.min(values.length - 1, Math.round(Number(input.value) || 0)))]) || 5;
      } catch (_) {}
    }
    return Number(input.value) || 5;
  }

  function renderDuration(preferredDuration = 5) {
    const variant = currentVariant();
    if (!variant) return;
    if (variant.inputSeconds) $('variantSelect').innerHTML = variantOptions(currentModel(), variant);
    setReferenceOptions('calc', currentModel(), variant);
    studio?.controls('calc',currentModel(),variant);
    const billing = variant.billing;
    const chips = $('durationChips');
    const rangeWrap = $('durationRangeWrap');
    const hint = $('durationHint');
    chips.innerHTML = '';
    hint.classList.add('hidden');
    hint.textContent = '';

    if (Array.isArray(billing.allowedDurations)) {
      rangeWrap.classList.add('hidden');
      chips.classList.remove('hidden');
      const selectedDuration = initialDurationForVariant(variant, preferredDuration);
      billing.allowedDurations.forEach((duration, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'duration-chip' + (Number(duration) === selectedDuration ? ' active' : '');
        button.textContent = duration + ' сек';
        button.dataset.duration = duration;
        button.onclick = () => {
          chips.querySelectorAll('button').forEach(x => x.classList.remove('active'));
          button.classList.add('active');
          renderManualUnits();
          renderResult();
          rememberCalculatorSelection();
          saveDeviceSettings();
        };
        chips.appendChild(button);
      });
    } else {
      chips.classList.add('hidden');
      rangeWrap.classList.remove('hidden');
      const range = billing.durationRange || { min: 1, max: 60, step: 1 };
      $('durationRange').min = range.min;
      $('durationRange').max = range.max;
      $('durationRange').step = range.step;
      const next = initialDurationForVariant(variant, preferredDuration);
      $('durationRange').value = next;
      $('durationNumber').value = next;
      $('durationNumber').min = range.min;
      $('durationNumber').max = range.max;
      $('durationNumber').step = range.step;
      if (range.generic && billing.type !== 'fixed_generation') {
        hint.textContent = 'Диапазон длительности здесь служебный для расчёта. Допустимую длину выбранного режима проверь в SYNTX.';
        hint.classList.remove('hidden');
      }
    }
  }

  function currentDuration() {
    const active = $('durationChips').querySelector('.active');
    return active ? Number(active.dataset.duration) : Number($('durationRange').value || $('durationNumber').value) || 5;
  }

  function manualKeyFor(modelId, variantId, duration) {
    return `${modelId}::${variantId}::${duration}`;
  }

  function manualTariffKeyFor(modelId, variantId) {
    return `${modelId}::${variantId}`;
  }

  function manualTokenTariffFor(modelId, variantId, duration) {
    const stored = settings.manualTokenTariffs?.[manualTariffKeyFor(modelId, variantId)];
    const exact = Number(stored?.unitsByDuration?.[String(duration)]);
    if (exact > 0) return exact;
    const model = pricing?.models?.find(item => item.id === modelId);
    const variant = model?.variants?.find(item => item.id === variantId);
    const legacyRate = Number(typeof stored === 'object' ? stored.unitsPerSecond : stored);
    return (variant?.billing?.type === 'manual_required' || model?.provider==='syntex' && variant?.catalog) && legacyRate > 0 && Number(duration) > 0
      ? legacyRate * Number(duration)
      : 0;
  }

  function hasManualTokenTariff(modelId, variantId, duration) {
    return manualTokenTariffFor(modelId, variantId, duration) > 0;
  }

  function tariffDurationsForVariant(variant) {
    const billing = variant?.billing || {};
    if (Array.isArray(billing.allowedDurations) && billing.allowedDurations.length) return billing.allowedDurations.map(Number);
    const range = billing.durationRange || { min: 1, max: 60, step: 1 };
    const min = Math.max(1, Number(range.min) || 1);
    const max = Math.max(min, Number(range.max) || 60);
    const step = Math.max(1, Number(range.step) || 1);
    const values = [];
    for (let value = min; value <= max; value += step) values.push(value);
    return values;
  }

  function manualTariffModel() {
    const provider = $('manualTariffProvider')?.value || 'syntex';
    return modelsForProvider(provider).find(model => model.id === $('manualTariffModel')?.value) || modelsForProvider(provider)[0];
  }

  function manualTariffVariant() {
    const model = manualTariffModel();
    const variants = model?.variants || [];
    return variants.find(variant => variant.id === $('manualTariffVariant')?.value) || variants[0];
  }

  function renderManualTariffEditor() {
    if (!pricing || !$('manualTariffProvider')) return;
    if ($('baseTariffDate')) {
      const date = pricing.baseTariffDate || pricing.updated;
      $('baseTariffDate').textContent = `Базовые тарифы: ${new Date(date + 'T00:00:00').toLocaleDateString('ru-RU')}`;
    }
    const availableProviders = visibleProviderIds().filter(provider => pricing.providers?.[provider] && modelsForProvider(provider).length);
    const previous = $('manualTariffProvider').value;
    const provider = availableProviders.includes(previous) ? previous : (availableProviders.includes('syntex') ? 'syntex' : availableProviders[0]);
    $('manualTariffProvider').innerHTML = availableProviders.map(id => `<option value="${esc(id)}" ${id === provider ? 'selected' : ''}>${esc(pricing.providers[id].name)}</option>`).join('');
    renderManualTariffModels();
    renderManualTariffList();
    renderCustomServiceList();
  }

  function localizedNumber(value) {
    return Number(String(value ?? '').trim().replace(',', '.'));
  }

  function saveCustomServiceTariff() {
    const providerName = $('customServiceName').value.trim();
    const modelName = $('customModelName').value.trim();
    const variantName = $('customVariantName').value.trim();
    const tokenPrice = localizedNumber($('customTokenRub').value);
    const tokenCurrency = $('customTokenCurrency').value;
    const tokenRub = Number.isFinite(tokenPrice) && tokenPrice>0 ? calc.packageCost({price:tokenPrice,units:1,currency:tokenCurrency},settings).unitRub : 0;
    const sourceDuration = localizedNumber($('customSourceDuration').value);
    const sourceUnits = localizedNumber($('customSourceUnits').value);
    const message = $('customServiceMessage');
    if (!providerName || !modelName || !variantName || !(tokenRub > 0) || !(sourceDuration > 0) || !(sourceUnits > 0)) {
      message.textContent = 'Заполните название сервиса, модель, режим, стоимость токена, длительность и расход токенов. Все числа должны быть больше нуля.';
      return;
    }

    settings.customTariffs ||= [];
    const normalize = value => String(value || '').trim().toLocaleLowerCase('ru-RU');
    const existingProvider = settings.customTariffs.find(row => normalize(row.providerName) === normalize(providerName));
    const providerId = existingProvider?.providerId || makeCustomId('custom-provider');
    settings.customTariffs.forEach(row => {
      if (row.providerId === providerId) {
        row.providerName = providerName;
        Object.assign(row,{tokenRub,tokenCurrency,tokenPrice});
      }
    });
    const existingModel = settings.customTariffs.find(row => row.providerId === providerId && normalize(row.modelName) === normalize(modelName));
    const modelId = existingModel?.modelId || makeCustomId('custom-model');
    settings.customTariffs.forEach(row => {
      if (row.providerId === providerId && row.modelId === modelId) row.modelName = modelName;
    });
    const existing = settings.customTariffs.find(row => row.providerId === providerId && row.modelId === modelId && normalize(row.variantName) === normalize(variantName));
    const saved = {
      id: existing?.id || makeCustomId('custom-tariff'),
      providerId,
      providerName,
      tokenRub, tokenCurrency, tokenPrice,
      modelId,
      modelName,
      variantId: existing?.variantId || makeCustomId('custom-variant'),
      variantName,
      sourceDuration,
      sourceUnits,
      unitsPerSecond: sourceUnits / sourceDuration,
      updatedAt: new Date().toISOString()
    };
    if (existing) Object.assign(existing, saved);
    else settings.customTariffs.push(saved);

    saveTariffSettings();
    rebuildPricingWithCustomServices();
    refreshProviderAccess();
    renderManualTariffEditor();
    renderTariffReference();
    renderModels();
    renderProject();
    message.textContent = `${existing ? 'Тариф обновлён' : 'Тариф добавлен'}: ${providerName} · ${modelName} · ${variantName}.`;
    ['customVariantName', 'customSourceUnits'].forEach(id => { $(id).value = ''; });
  }

  function renderCustomServiceList() {
    const list = $('customServiceList');
    if (!list) return;
    const rows = Array.isArray(settings.customTariffs) ? settings.customTariffs.filter(row=>!retiredTariff(row)) : [];
    if (!rows.length) {
      list.innerHTML = '<div class="manual-tariff-empty">Собственных сервисов и моделей пока нет.</div>';
      return;
    }
    list.innerHTML = rows.map(row => `
      <article class="manual-tariff-row custom-service-row" data-id="${esc(row.id)}">
        <div><strong>${esc(row.providerName)} · ${esc(row.modelName)}</strong><span>${esc(row.variantName)} · ${fmtNum(row.sourceUnits, 4)} токенов за ${fmtNum(row.sourceDuration, 2)} сек · 1 токен = ${fmtNum(row.tokenPrice || row.tokenRub, 6)} ${esc(row.tokenCurrency || 'RUB')}</span></div>
        <strong>${fmtNum(row.unitsPerSecond, 4)} ток./сек</strong>
        <button class="manual-tariff-remove" type="button" aria-label="Удалить пользовательский тариф ${esc(row.modelName)}">${removeIcon}</button>
      </article>`).join('');
    list.querySelectorAll('.manual-tariff-remove').forEach(button => button.addEventListener('click', () => {
      const id = button.closest('.custom-service-row')?.dataset.id;
      const row = settings.customTariffs.find(item => item.id === id);
      if (!row || !confirm(`Удалить тариф «${row.providerName} · ${row.modelName} · ${row.variantName}»? Фактические записи сохранят фиксированные суммы, а строки сметы с этой моделью потребуется заменить.`)) return;
      settings.customTariffs = settings.customTariffs.filter(item => item.id !== id);
      saveTariffSettings();
      rebuildPricingWithCustomServices();
      refreshProviderAccess();
      renderManualTariffEditor();
      renderTariffReference();
      setProvider(safeProvider(currentProvider), false);
      renderProject();
      $('customServiceMessage').textContent = 'Пользовательский тариф удалён.';
    }));
  }

  function renderManualTariffModels() {
    if (!pricing || !$('manualTariffModel')) return;
    const provider = $('manualTariffProvider').value;
    const models = modelsForProvider(provider);
    const previous = $('manualTariffModel').value;
    const preferred = provider === 'syntex' ? 'syntx-seedance-25' : models[0]?.id;
    const selected = models.some(model => model.id === previous) ? previous : (models.some(model => model.id === preferred) ? preferred : models[0]?.id);
    $('manualTariffModel').innerHTML = models.map(model => `<option value="${esc(model.id)}" ${model.id === selected ? 'selected' : ''}>${esc(model.name)}</option>`).join('');
    renderManualTariffVariants();
  }

  function renderManualTariffVariants() {
    const model = manualTariffModel();
    if (!model) return;
    const variants = model.variants.filter(v=>(!v.archive && (!v.catalog?.promo || offerOpen())) || settings.manualTokenTariffs?.[model.id+'::'+v.id]).sort((a,b) => {
      if (!a.inputSeconds && !b.inputSeconds) return 0;
      if (!a.inputSeconds || !b.inputSeconds) return a.inputSeconds ? 1 : -1;
      return a.resolution.localeCompare(b.resolution, 'en', {numeric:true}) || a.inputSeconds-b.inputSeconds;
    });
    const previous = $('manualTariffVariant').value;
    const selected = variants.some(variant => variant.id === previous) ? previous : variants[0]?.id;
    $('manualTariffVariant').innerHTML = variants.map(variant => `<option value="${esc(variant.id)}" ${variant.id === selected ? 'selected' : ''}>${esc(variant.label)}</option>`).join('');
    renderManualTariffDuration();
  }

  function renderManualTariffDuration() {
    const variant = manualTariffVariant();
    if (!variant) return;
    const values = tariffDurationsForVariant(variant);
    const previous = Number($('manualTariffDuration').value);
    const selected = values.includes(previous) ? previous : values[0];
    $('manualTariffDuration').innerHTML = values.map(value => `<option value="${value}" ${value === selected ? 'selected' : ''}>${value} сек</option>`).join('');
    const model = manualTariffModel();
    const savedUnits = manualTokenTariffFor(model.id, variant.id, selected);
    $('manualTariffTokens').value = savedUnits > 0 ? Number(savedUnits.toFixed(2)) : '';
  }

  function saveManualTokenTariff() {
    const model = manualTariffModel();
    const variant = manualTariffVariant();
    const duration = Number($('manualTariffDuration').value);
    const units = Number(String($('manualTariffTokens').value).replace(',', '.'));
    if (!model || !variant || !(duration > 0) || !(units > 0)) {
      $('manualTariffMessage').textContent = 'Укажите модель, режим, длительность и расход токенов больше нуля.';
      return;
    }
    const key = manualTariffKeyFor(model.id, variant.id);
    const previous = settings.manualTokenTariffs[key];
    settings.manualTokenTariffs[key] = {
      unitsByDuration: {
        ...(previous?.unitsByDuration || {}),
        [String(duration)]: units
      },
      updatedAt: new Date().toISOString()
    };
    saveTariffSettings();
    $('manualTariffMessage').textContent = `Пользовательский тариф сохранён: ${model.name} · ${variant.label}: ${fmtNum(units, 2)} токенов за ${duration} сек.`;
    renderManualTariffList();
    renderManualUnits();
    renderResult();
    renderProject();
  }

  function renderManualTariffList() {
    const list = $('manualTariffList');
    if (!list || !pricing) return;
    const entries = Object.entries(settings.manualTokenTariffs || {})
      .flatMap(([key, saved]) => {
        const [modelId, variantId] = key.split('::');
        if (modelId.startsWith('dreamina-plus-')) return [];
        const model = pricing.models.find(item => item.id === modelId);
        const variant = model?.variants.find(item => item.id === variantId);
        const durationEntries = Object.entries(saved?.unitsByDuration || {});
        if (durationEntries.length) {
          return durationEntries.map(([duration, units]) => ({ key, duration: Number(duration), units: Number(units), model, variant, legacy: false }));
        }
        const unitsPerSecond = Number(typeof saved === 'object' ? saved.unitsPerSecond : saved);
        const sourceDuration = Number(typeof saved === 'object' ? saved.sourceDuration : 1);
        const sourceUnits = Number(typeof saved === 'object' ? saved.sourceUnits : saved);
        return unitsPerSecond > 0 ? [{ key, duration: sourceDuration, units: sourceUnits, unitsPerSecond, model, variant, legacy: true }] : [];
      })
      .filter(item => item.units > 0)
      .sort((a, b) => `${a.model?.name || a.key} ${a.duration}`.localeCompare(`${b.model?.name || b.key} ${b.duration}`, 'ru'));

    if (!entries.length) {
      list.innerHTML = '<div class="manual-tariff-empty">Сохранённых ручных тарифов пока нет.</div>';
      return;
    }
    list.innerHTML = entries.map(item => `
      <article class="manual-tariff-row" data-key="${esc(item.key)}" data-duration="${item.duration}" data-legacy="${item.legacy ? 'true' : 'false'}">
        <div><strong>${esc(item.model?.name || item.key)}</strong><span>${esc(item.variant?.label || 'Режим из прежней базы')} · ${item.duration} сек</span></div>
        <strong>${fmtNum(item.units, 2)} токенов</strong>
        <button class="manual-tariff-remove" type="button" aria-label="Удалить ручной тариф ${esc(item.model?.name || item.key)}">${removeIcon}</button>
      </article>`).join('');
    list.querySelectorAll('.manual-tariff-remove').forEach(button => button.addEventListener('click', () => {
      const key = button.closest('.manual-tariff-row')?.dataset.key;
      const duration = button.closest('.manual-tariff-row')?.dataset.duration;
      const legacy = button.closest('.manual-tariff-row')?.dataset.legacy === 'true';
      if (!key) return;
      if (legacy) {
        delete settings.manualTokenTariffs[key];
      } else {
        const saved = settings.manualTokenTariffs[key];
        if (saved?.unitsByDuration) delete saved.unitsByDuration[String(duration)];
        if (!Object.keys(saved?.unitsByDuration || {}).length) delete settings.manualTokenTariffs[key];
      }
      saveTariffSettings();
      $('manualTariffMessage').textContent = 'Ручной тариф удалён. Для этой комбинации снова будет использоваться расчёт по токенам.';
      renderManualTariffList();
      renderManualTariffDuration();
      renderManualUnits();
      renderResult();
      renderProject();
    }));
  }

  function resetManualTokenTariffs() {
    if (!confirm('Удалить все пользовательские тарифы и вернуться к базовым значениям? Проекты и настройки пакетов не изменятся.')) return;
    settings.manualTokenTariffs = {};
    settings.syntexManualUnits = {};
    saveTariffSettings();
    $('manualTariffMessage').textContent = 'Пользовательские поправки удалены. Используются базовые тарифы.';
    renderManualTariffEditor();
    renderManualUnits();
    renderResult();
    renderProject();
  }

  function manualKey() {
    const model = currentModel();
    const variant = currentVariant();
    return model && variant ? manualKeyFor(model.id, variant.id, currentDuration()) : '';
  }

  function getStoredManualUnits() {
    return settings.syntexManualUnits?.[manualKey()] ?? '';
  }

  function setStoredManualUnits(value) {
    const key = manualKey();
    if (!key) return;
    const n = Number(String(value).replace(',', '.'));
    if (n > 0) settings.syntexManualUnits[key] = n;
    else delete settings.syntexManualUnits[key];
    saveTariffSettings();
  }

  function renderManualUnits() {
    const model = currentModel();
    const variant = currentVariant();
    if (!variant) return;
    const needed = variant.billing.type === 'manual_required' && !hasManualTokenTariff(model?.id, variant.id, currentDuration());
    $('manualUnitsField').classList.toggle('hidden', !needed);
    $('manualUnits').value = needed ? getStoredManualUnits() : '';
  }

  function calculate() {
    return window.AIVideoCalculator.calculateSelection(pricing, settings, currentModel().id, currentVariant().id, currentDuration(), getStoredManualUnits(), studio?.inputs('calc',currentVariant()));
  }

  function effectiveStatus(result) {
    return result.variant.status || result.model.status || 'manual';
  }

  function syntexEquivalent(modelId, variantId, inputs, duration) {
    const source = pricing?.models?.find(m => m.id === modelId);
    const v = source?.variants.find(x=>x.id===variantId);
    if (!v) return null;
    const refs = inputs?.length ? inputs : v.inputSeconds ? [v.inputSeconds] : [];
    if (!Array.isArray(refs) || !refs.every(n=>Number.isInteger(n) && n>0)) return null;
    const input = refs.reduce((a,b)=>a+b,0);
    // Always use the actual target ID. A missing mode must never pick the first option.
    function match(id, key, warning = '') {
      const model = pricing.models.find(m=>m.id===id && m.provider==='syntex');
      const target = model?.variants.find(x=>x.id===key);
      if (!target || (duration!=null && !tariffDurationsForVariant(target).includes(Number(duration)))) return null;
      if (target.catalog && !target.catalog.matchInput &&
          (target.inputSeconds!==input || refs.length>target.catalog.maxRefs)) return null;
      return {modelId:id, variantId:key, inputs:target.catalog ? refs : [], warning};
    }
    if (source.provider === 'syntex') {
      const legacyVideo = /^syntx-seedance-(20|25)$/.test(modelId) && /^(omni-reference-|.+-video-)/.test(variantId);
      return match(modelId,variantId,legacyVideo ? 'Прежний тариф без учёта длины исходника' : '');
    }

    if (modelId === 'dreamina-seedance-26-flash') {
      const parts = /^cli-(first|frames)-(720p|1080p)$/.exec(variantId);
      return parts && !input ? match('syntx-seedance-26-flash', parts[1]+'-'+parts[2]) : null;
    }

    if (modelId === 'dreamina-happywan' || modelId === 'dreamina-happywan-prime') {
      const parts = /^cli-(t2v|first|frames|image|video\d+)-(480p|720p|1080p)$/.exec(variantId);
      if (!parts) return null;
      const [,kind,q] = parts;
      const mode = kind.startsWith('video') ? 'video'+input : kind==='first' ? 'frames' : kind;
      return match(modelId.replace('dreamina-', 'syntx-'), mode+'-'+q,
        kind==='first' ? 'Ориентир по двум кадрам' : '');
    }

    if (modelId==='dreamina-seedance-10-fast') {
      const parts=/^cli-(t2v|first)-(720|1080)p$/.exec(variantId);
      return parts ? match('syntx-seedance',(parts[1]==='first'?'i2v-':'')+'10-pro-fast-'+parts[2]) : null;
    }

    // Keep the existing Seedance rates. They distinguish video from no video,
    // but their price grid has no separate dimension for source length.
    const seedance = /^dreamina-seedance-(20|25)(?:-(mini|fast))?$/.exec(modelId);
    if (seedance) {
      const res = String(variantId).match(/(480|720|1080|4k)p?$/i)?.[1]?.toLowerCase();
      if (!res) return null;
      const video = /^(omni-reference-|cli-video)/.test(variantId);
      const mode = seedance[1]==='25' ? (video?'omni-reference':'k-frames')
        : (seedance[2]||'pro')+(video?'-video':'');
      return match('syntx-seedance-'+seedance[1],mode+'-'+res,
        video?'Прежний тариф без учёта длины исходника':'Прежний тариф');
    }

    const key = variantId.replace(/-offer$/,'');
    const res = v.resolution?.toLowerCase();
    if (modelId==='kling-30' && /^motion\d+-(720|1080)$/.test(key)) {
      if (refs.length!==1 || input!==Number(duration)) return null;
      return match('syntx-kling','motion-30-'+res.replace(/p$/,''));
    }
    if (modelId==='kling-45') {
      const mode = /^(t2v|first|frames)-/.exec(key)?.[1];
      return mode ? match('syntx-kling-45',mode+'-'+res) : null;
    }
    if (modelId==='kling-40') {
      if (/^(omni-reference-video|video\d+)-/.test(key))
        return input ? match('syntx-kling-40','video'+input+'-'+res) : null;
      const mode = /^(t2v|keyframes|omni-reference|two-images)-/.exec(key)?.[1];
      const mapped = {t2v:'t2v',keyframes:'frames','omni-reference':'omni','two-images':'image'}[mode];
      return mapped ? match('syntx-kling-40',mapped+'-'+res,
        mode==='two-images'?'Ориентир по одному фото':'') : null;
    }
    if (modelId==='kling-30-turbo') {
      const parts = /^(t2v|first)-(720|1080)$/.exec(key);
      return parts ? match('syntx-kling',(parts[1]==='first'?'i2v':'t2v')+'-30-turbo-'+parts[2]) : null;
    }
    if (modelId==='kling-o1-old') {
      // SYNTX did not expose a resolution. Never use a motion reference as an edit.
      if (!pricing.syntexCatalog || !v.catalog) return null;
      const mode = /^edit\d+-/.test(key) && refs.length===1 && input===Number(duration) ? 'v2v' :
        /^(720|1080)-na$/.test(key) && !input ? 't2v' : null;
      return mode ? match('syntx-kling','o1-'+mode,'Ориентир · разрешение в SYNTX не указано') : null;
    }
    const klingVariants = {
      'kling-25': {'720-na':'t2v-25-turbo-720','1080-na':'t2v-25-turbo-1080'},
      'kling-26': {'720-na':'t2v-26-720','1080-na':'t2v-26-1080','1080-a':'t2v-26-1080-a'},
      'kling-30': {'720-na':'t2v-30-720','1080-na':'30-1080-na','4k-na':'t2v-30-4k',
        '720-a':'t2v-30-720-a','1080-a':'30-1080-a','4k-a':'t2v-30-4k-a'}
    };
    const mapped = klingVariants[modelId]?.[key];
    if (!mapped) return null;
    // Keep explicit overrides even if the user's old key predates two-frame quotes.
    if (v.catalog && pricing.syntexCatalog) {
      const first = 'i2v-'+modelId.slice(6)+(modelId==='kling-25'?'-turbo':'')+'-'+key.replace(/-na$/,'');
      const manual = id=>manualTokenTariffFor('syntx-kling',id,duration)>0;
      const frames = 'frames-'+modelId.slice(6)+'-'+key.replace(/-na$/,'');
      if (!manual(frames)) {
        if (manual(first)) return match('syntx-kling',first,'Ориентир по первому кадру');
        if (manual(mapped)) return match('syntx-kling',mapped,'Текст вместо ключевых кадров');
      }
      const exact=match('syntx-kling',frames);
      if (exact) return exact;
      return match('syntx-kling',first,'Ориентир по первому кадру');
    }
    return match('syntx-kling',mapped);
  }

  // Only versions absent from SYNTX. A locked model or a missing quote is not evidence of absence.
  const unavailableSyntexModels = new Set(['kling-40-flash', 'kling-40-hdr', 'dreamina-seedance-25-draft']);
  const unavailableSyntexMessage = 'Модель пока недоступна в SYNTX';

  function syntexComparison(modelId, variantId, duration, count = 1, manualUnits = 0, inputs) {
    const target = syntexEquivalent(modelId, variantId, inputs, duration);
    if (!target && unavailableSyntexModels.has(modelId)) {
      return { error:unavailableSyntexMessage, unavailable:true };
    }
    if (!target) return { error:'Для этих параметров нет сопоставимой цены SYNTX.' };
    try {
      const manual = target.modelId===modelId ? manualUnits :
        settings.syntexManualUnits?.[manualKeyFor(target.modelId,target.variantId,duration)];
      const result = calc.calculateSelection(pricing,settings,target.modelId,target.variantId,duration,manual,target.inputs);
      const quantity = Math.max(1, Number(count) || 1);
      const isManual = result.pricingMode.startsWith('manual') || result.variant.billing.type==='manual_required';
      const status = isManual ? ['Свой тариф',target.warning].filter(Boolean).join(' · ') : target.warning ||
        (result.variant.catalog?.provided ? result.calculationNote :
          result.quoteStatus==='estimate' ? 'По формуле' : result.quoteStatus==='exact' ? 'Проверено' : '');
      const timing = result.variant.billing.type==='fixed_generation' ? 'за запрос' :
        result.variant.catalog?.extend ? 'Вход '+target.inputs.join(' + ')+' с · продление '+duration+' с' :
        target.inputs.length ? 'Вход '+target.inputs.join(' + ')+' с · выход '+duration+' с' : duration+' с';
      const title = result.variant.catalog?.flat ? result.variant.label : result.model.name+' · '+result.variant.label;
      return {
        rub:result.rub*quantity, units:result.units*quantity, count:quantity,
        label:title.replace(/ · вход \d+ с/,'')+' · '+timing+(quantity>1?' × '+quantity:''),
        status, estimated:Boolean(target.warning) || (!isManual && ['estimate','provided'].includes(result.quoteStatus))
      };
    } catch (error) {
      return { error: error.message };
    }
  }

  function compareProjectItem(item, count) {
    const manual = Number(item.manualUnits)>0 ? item.manualUnits : item.provider==='syntex' ? item.units : 0;
    return syntexComparison(item.modelId,item.variantId,item.duration,count,manual,item.inputs);
  }

  function syntexItemsComparison(items, estimate) {
    let estimated = 0;
    let unavailable = 0;
    const aggregate = calc.aggregateComparisons(items, estimate, (item, count) => {
      const result = compareProjectItem(item,count);
      if (result.estimated) estimated++;
      if (result.unavailable) unavailable++;
      return result;
    });
    if (unavailable && unavailable === aggregate.total) return { error:unavailableSyntexMessage };
    if (!aggregate.compared) return { error: aggregate.total ? 'Для позиций нет заполненных точных аналогов SYNTX.' : 'Сначала добавьте генерации.' };
    const positionEnding = aggregate.compared % 100 >= 11 && aggregate.compared % 100 <= 14
      ? 'позиций'
      : aggregate.compared % 10 === 1
        ? 'позиция'
        : aggregate.compared % 10 >= 2 && aggregate.compared % 10 <= 4
          ? 'позиции'
          : 'позиций';
    return {
      rub: aggregate.rub,
      units: aggregate.units,
      count: aggregate.compared,
      missing: aggregate.missing,
      status: [estimated ? 'Ориентировочных позиций — '+estimated : '',
        unavailable ? unavailableSyntexMessage : ''].filter(Boolean).join(' · '),
      label: `${aggregate.compared} ${positionEnding}`
    };
  }

  function comparisonProjectItems(estimate) {
    const working = estimate ? projectItems : actualItems;
    if (Array.isArray(working) && working.length) return working;
    const saved = activeProject();
    const persisted = estimate ? saved?.items : saved?.actualItems;
    return Array.isArray(persisted) ? persisted : [];
  }

  function toggleSyntexComparison(button, output, calculateComparison) {
    if (!button || !output) return;
    const opening = output.classList.contains('hidden');
    if (!opening) {
      output.classList.add('hidden');
      button.setAttribute('aria-expanded', 'false');
      return;
    }
    const result = calculateComparison();
    output.classList.remove('hidden');
    button.setAttribute('aria-expanded', 'true');
    output.classList.toggle('has-error', Boolean(result.error));
    if (result.error) {
      output.textContent = result.error;
      return;
    }
    output.innerHTML = `
      <span class="syntex-comparison-label">${esc(result.label)}</span>
      <strong class="syntex-comparison-rub">${fmtMoney(result.rub)}</strong>
      <span class="syntex-comparison-meta">${fmtNum(result.units, 2)} токенов${result.status ? ' · '+esc(result.status) : ''}${result.missing ? ` · без точного аналога: ${result.missing}` : ''}</span>`;
  }

  function syntexCompareMarkup(className = '') {
    return `<div class="syntex-compare-wrap ${className}"><button class="syntex-compare" type="button" aria-label="Сравнить стоимость в SYNTX" title="Сравнить в SYNTX" aria-expanded="false"><img class="syntex-mark" src="https://syntx.ai/favicons/favicon.svg" alt=""></button><span class="syntex-comparison hidden" role="status"></span></div>`;
  }

  function bindInlineSyntexComparison(container, calculateComparison) {
    const button = container?.querySelector('.syntex-compare');
    const output = container?.querySelector('.syntex-comparison');
    if (button && output) button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      toggleSyntexComparison(button, output, calculateComparison);
    });
  }

  function renderResult() {
    if (!pricing || !currentModel() || !currentVariant()) return;
    updateFlashDiscount('calculatorDiscountField', 'calculatorDiscount', currentModel(), currentVariant());
    $('calculatorSyntexComparison')?.classList.add('hidden');
    $('compareCalculatorSyntex')?.setAttribute('aria-expanded', 'false');
    let result;
    try {
      result = calculate();
    } catch (error) {
      studio?.showResult('calc',null);
      $('resultPrice').textContent = '—';
      $('calculatorSummaryPrice').textContent = '—';
      $('resultMeta').innerHTML = `<span>${esc(error.message)}</span><span>Модель присутствует в каталоге, но расход токенов нужно подтвердить.</span>`;
      $('resultStatus').className = 'status unverified';
      $('resultStatus').textContent = '⚠ тариф не внесён';
      return;
    }

    $('resultPrice').textContent = fmtMoney(result.rub);
    $('calculatorSummaryPrice').textContent = fmtMoney(result.rub);
    if (studio) {studio.showResult('calc',result);return;}
    const unitName = pricing.providers[result.model.provider].unit === 'credits' ? 'credits' : 'токенов';
    $('resultMeta').innerHTML = result.pricingMode === 'manual_duration_override'
      ? `<span>Пользовательский тариф: ${fmtNum(result.units, 2)} токенов за ${fmtNum(result.duration, 2)} сек</span><span>1 токен = ${fmtUnitMoney(result.unitRub)}</span><span>${cloudSession ? 'Поправка синхронизирована с личным облаком.' : 'Поправка хранится только в этом браузере.'}</span>`
      : result.pricingMode === 'manual_tokens_per_second'
      ? `<span>Ручной тариф: ${fmtNum(result.manualTokensPerSecond, 2)} токенов / сек</span><span>${fmtNum(result.duration, 2)} сек × ${fmtNum(result.manualTokensPerSecond, 2)} токенов / сек</span><span>1 токен = ${fmtUnitMoney(result.unitRub)} · ${cloudSession ? 'тариф синхронизирован с личным облаком.' : 'тариф будет синхронизирован после входа.'}</span>`
      : `<span>${fmtNum(result.units, 2)} ${unitName}</span>${settings.displayCurrency !== 'USD' && result.usd !== null ? `<span>≈ ${fmtUsd(result.usd)}</span>` : ''}<span>1 ${result.model.provider === 'kling' ? 'credit' : 'токен'} = ${fmtUnitMoney(result.unitRub)}</span>${result.model.provider === 'syntex' ? '<span>Расчёт по пакету SYNTX</span>' : `<span> ${calc.readPackage(result.model.provider,settings,pricing).currency === 'RUB' ? 'Пакет в рублях без надбавки' : 'Расчётный курс ' + fmtNum(calc.rates(settings).effectiveUsdRub, 4) + ' ₽/$'}</span>`}<span>Тарифная база: ${esc(pricing.updated)}</span>`;
    const status = effectiveStatus(result);
    $('resultMeta').innerHTML += calculationNoteMarkup(result.calculationNote);
    $('resultStatus').className = 'status ' + status;
    $('resultStatus').textContent = ['manual_duration_override', 'manual_tokens_per_second'].includes(result.pricingMode) ? '● свой тариф' : status === 'verified' ? '✓ verified' : status === 'unverified' ? '⚠ unverified' : '● manual';
    if (result.quoteStatus) {
      $('resultStatus').className = 'status ' + (result.quoteStatus === 'exact' ? 'verified' : 'manual');
      $('resultStatus').textContent = result.quoteStatus === 'provided' ? 'Цена пользователя' :
        result.quoteStatus === 'exact' ? '✓ Оценка CLI' : '≈ Расчёт';
    }
  }

  function createNewProject() {
    openProjectNameDialog('create');
  }

  function openProjectNameDialog(mode) {
    projectDialogMode = mode;
    const project = activeProject();
    $('projectNameTitle').textContent = mode === 'rename' ? 'Переименовать проект' : 'Новый проект';
    $('saveProjectName').textContent = mode === 'rename' ? 'Сохранить название' : 'Создать проект';
    $('newCostOption').hidden = mode==='rename';
    $('newCostOnly').checked = false;
    $('projectNameInput').value = mode === 'rename' && project ? project.name : '';
    $('projectNameError').classList.add('hidden');
    const dialog = $('projectNameDialog');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    setTimeout(() => $('projectNameInput').focus(), 0);
  }

  function closeProjectNameDialog() {
    const dialog = $('projectNameDialog');
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  function saveProjectName(event) {
    event.preventDefault();
    const name = window.AIVideoProjectStore.normalizeName($('projectNameInput').value, '');
    if (!name) {
      $('projectNameError').classList.remove('hidden');
      $('projectNameInput').focus();
      return;
    }

    if (projectDialogMode === 'rename') {
      const project = activeProject();
      if (project) {
        project.name = name;
        project.updatedAt = new Date().toISOString();
      }
    } else {
      syncActiveProjectState(false);
      const meta = defaultProjectMeta();
      if ($('newCostOnly').checked) meta.costOnly=true;
      const project = window.AIVideoProjectStore.createProject(name, meta, meta.costOnly ? null : defaultProjectItem());
      projects.unshift(project);
      activeProjectId = project.id;
      loadActiveProjectState();
      $('projectHistory').open = false;
    }

    actualDraft = { provider: settings.lastActualProvider || 'kling', modelId: '', variantId: '', duration: 5, manualUnits: '' };
    closeProjectNameDialog();
    saveLocal();
    renderProject();
    studio?.afterCreate();
  }

  function openSavedProject(id) {
    if (id === activeProjectId) return;
    syncActiveProjectState(false);
    activeProjectId = id;
    loadActiveProjectState();
    actualDraft = { provider: settings.lastActualProvider || 'kling', modelId: '', variantId: '', duration: 5, manualUnits: '' };
    window.AIVideoProjectStore.save(projects, activeProjectId);
    $('projectHistory').open = false;
    renderProject();
  }

  function closeActiveProject() {
    if (!activeProject()) return;
    // Сворачивание не является изменением проекта и не должно выигрывать конфликт синхронизации.
    syncActiveProjectState(false);
    activeProjectId = '';
    projectItems = [];
    actualItems = [];
    projectMeta = defaultProjectMeta();
    window.AIVideoProjectStore.save(projects, activeProjectId);
    $('projectHistory').open = true;
    renderProject();
  }

  async function toggleProjectCompletion() {
    const project = activeProject();
    if (!project || $('completeProject').disabled) return;
    if (project.status !== 'completed') {
      const total=calc.calculateProject(projectItems, projectMeta, actualItems).actualCost;
      if (!confirm('Завершить проект «'+project.name+'»?\nРасходы — '+fmtMoney(total)+'. Проект сохранится в истории. Его можно будет вернуть в работу.')) return;
    }

    syncActiveProjectState(false);
    clearTimeout(projectSyncTimers.get(project.id));
    projectSyncTimers.delete(project.id);
    const completing = project.status !== 'completed';
    const now = new Date().toISOString();
    project.status = completing ? 'completed' : 'active';
    project.completedAt = completing ? now : null;
    project.reopenedAt = completing ? null : now;
    project.updatedAt = now;
    projectMutationVersions.set(project.id,(projectMutationVersions.get(project.id)||0)+1);
    window.AIVideoProjectStore.save(projects, activeProjectId);
    const epoch=projectLibraryEpoch;
    $('completeProject').disabled=true;
    if (cloudSession) {
      $('syncStatus').textContent = completing ? 'Сохраняем завершённый проект…' : 'Возвращаем проект в работу…';
      try {
        await projectSaveChains.get(project.id)?.catch(()=>{});
        if(epoch!==projectLibraryEpoch)return;
        const saved=await window.AIVideoCloud.saveProject(project);
        if(epoch!==projectLibraryEpoch)return;
        if(window.AIVideoProjectStore.cloudProjectResponseWins(project,saved)) {
          projects=projects.map(p=>p.id===saved.id?saved:p);
          if(activeProjectId===project.id)loadActiveProjectState();
          window.AIVideoProjectStore.save(projects,activeProjectId);
        }
        $('syncStatus').textContent = `Синхронизировано ${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
      } catch (_) {
        $('syncStatus').textContent = 'Offline: статус сохранён локально';
      }
    }

    $('completeProject').disabled=false;
    if (completing && activeProjectId === project.id) {
      activeProjectId = '';
      loadActiveProjectState();
      window.AIVideoProjectStore.save(projects, activeProjectId);
      $('projectHistory').open = true;
    }
    renderProject();
  }

  async function deleteSavedProject(id) {
    const project = projects.find(item => item.id === id);
    if (!project || !confirm(`Удалить проект «${project.name}»? Это действие нельзя отменить.`)) return;
    clearTimeout(projectSyncTimers.get(id));
    projectSyncTimers.delete(id);
    const deletedAt = new Date().toISOString();
    project.deletedAt = deletedAt;
    project.updatedAt = deletedAt;
    if (activeProjectId === id) {
      activeProjectId = '';
      loadActiveProjectState();
    }
    window.AIVideoProjectStore.save(projects, activeProjectId);
    renderProject();
    if (cloudSession) {
      try {
        await window.AIVideoCloud.saveProject(project);
        $('syncStatus').textContent = 'Проект удалён из облака';
      } catch (_) {
        $('syncStatus').textContent = 'Удалён на устройстве. Синхронизируем при подключении.';
      }
    }
  }

  function savedProjectSelection(provider) {
    const saved = settings.lastProjectSelectionByProvider?.[provider]
      || settings.lastCalculatorSelectionByProvider?.[provider]
      || {};
    return {
      modelId: saved.modelId || settings.lastProjectModelByProvider?.[provider] || (provider === 'kling' ? 'kling-30' : ''),
      variantId: saved.variantId || '',
      inputs: saved.inputs || [], duration: Number(saved.duration) || 5
    };
  }

  function rememberProjectSelection(item) {
    const model = getProjectModel(item);
    const variant = getProjectVariant(item, model);
    if (!model || !variant) return;
    settings.lastProjectModelByProvider[model.provider] = model.id;
    const selection = {
      modelId: model.id,
      variantId: variant.id,
      inputs: item.inputs || [], duration: initialDurationForVariant(variant, item.duration)
    };
    settings.lastProjectSelectionByProvider[model.provider] = selection;
    settings.lastCalculatorSelectionByProvider[model.provider] = { ...selection };
    settings.lastProjectProvider = model.provider;
  }

  function defaultProjectItem(provider = settings.lastProjectProvider || settings.lastCalculatorProvider || 'kling') {
    provider = safeProvider(provider);
    const models = modelsForProvider(provider);
    const saved = savedProjectSelection(provider);
    const model = models.find(item => item.id === saved.modelId) || models[0];
    const variant = freshVariant(model,saved.variantId);
    return recalcProjectItem({
      id: 'p-' + Date.now() + '-' + Math.random().toString(16).slice(2),
      provider,
      modelId: model?.id || '',
      variantId: variant?.id || '',
      ...(variant?.inputSeconds && saved.inputs?.length ? {inputs:[...saved.inputs]} : {}),
      duration: variant ? initialDurationForVariant(variant, saved.duration) : 5,
      manualUnits: '',
      qty: 1,
      generationsPerVideo: 1,
      rub: 0,
      units: 0
    });
  }

  function getProjectModel(item) {
    return pricing.models.find(model => model.id === item.modelId && model.provider === item.provider) || modelsForProvider(item.provider)[0];
  }

  function getProjectVariant(item, model = getProjectModel(item)) {
    return model?.variants.find(variant => variant.id === item.variantId) || model?.variants?.[0];
  }

  function normalizeProjectItem(item) {
    if (retiredExpense(item)) return item;
    if (!availableProviderIds().includes(item.provider)) item.provider = 'kling';
    const model = getProjectModel(item);
    if (!model) return item;
    item.modelId = model.id;
    const variant = getProjectVariant(item, model);
    if (!variant) return item;
    item.variantId = variant.id;
    item.duration = initialDurationForVariant(variant, item.duration);
    item.qty = Math.max(1, Math.round(Number(item.qty) || 1));
    item.generationsPerVideo = Math.max(1, Math.min(30, Math.round(Number(item.generationsPerVideo ?? item.extraQty) || 1)));
    delete item.extraQty;
    if (variant.billing.type === 'manual_required' && !hasManualTokenTariff(model.id, variant.id, item.duration) && !(Number(item.manualUnits) > 0)) {
      const saved = settings.syntexManualUnits?.[manualKeyFor(model.id, variant.id, item.duration)];
      if (Number(saved) > 0) item.manualUnits = Number(saved);
    }
    return item;
  }

  function recalcProjectItem(item, force = false) {
    if (retiredExpense(item)) return item;
    const key = [item.modelId,item.variantId,item.duration].join('::');
    if (!force && Number.isFinite(item.rub) && (item.units > 0 || item.finance) && !item.calcError) return item;
    delete item.dreaminaSnapshot;
    delete item.finance;
    normalizeProjectItem(item);
    item.calcError = '';
    try {
      const current=getProjectVariant(item);
      if (!current?.inputSeconds || item.inputs?.reduce((a,b)=>a+b,0)!==current.inputSeconds) delete item.inputs;
      const result = window.AIVideoCalculator.calculateSelection(pricing, settings, item.modelId, item.variantId, item.duration, item.manualUnits,item.inputs);
      item.rub = result.rub;
      item.units = result.units;
      item.name = result.model.name;
      item.variant = result.variant.label;
      if (result.quoteStatus) item.dreaminaSnapshot = key;
      const pack=calc.readPackage(item.provider,settings,pricing);
      item.finance=calc.financeSnapshot(item,settings,pack,packageName(item.provider,pack),new Date().toISOString(),'estimate');
      if (result.calculationNote) item.calculationNote = result.calculationNote;
      else delete item.calculationNote;
    } catch (error) {
      item.rub = 0;
      item.units = 0;
      item.calcError = error.message;
    }
    return item;
  }

  function projectDurationControl(item, variant) {
    const billing = variant.billing || {};
    if (Array.isArray(billing.allowedDurations) && billing.allowedDurations.length) {
      const values = billing.allowedDurations.map(Number);
      const normalized = initialDurationForVariant(variant, item.duration);
      const index = Math.max(0, values.indexOf(Number(normalized)));
      return `<div class="project-duration-slider"><input class="project-duration-range" type="range" min="0" max="${Math.max(0, values.length - 1)}" step="1" value="${index}" data-values="${esc(JSON.stringify(values))}"><output class="project-duration-value">${esc(values[index])} сек</output></div>`;
    }
    const range = billing.durationRange || { min: 1, max: 60, step: 1 };
    const normalized = initialDurationForVariant(variant, item.duration);
    return `<div class="project-duration-slider"><input class="project-duration-range" type="range" min="${esc(range.min)}" max="${esc(range.max)}" step="${esc(range.step)}" value="${esc(normalized)}"><output class="project-duration-value">${esc(normalized)} сек</output></div>`;
  }

  function bindEstimateRemoval(row, item, archived = false) {
    row.querySelector('.remove').addEventListener('click', () => {
      if (activeProject()?.status !== 'active') return;
      if (archived && !confirm('Удалить архивную позицию из сметы? Этого тарифа больше нет в каталоге.')) return;
      projectItems = projectItems.filter(x => x.id !== item.id);
      saveLocal();
      renderProject();
    });
  }

  function projectRow(item, index) {
    const available = pricing.models.find(m=>m.id===item.modelId && m.provider===item.provider)
      ?.variants.find(v=>v.id===item.variantId);
    // A saved manual line may use a length that the new service no longer offers.
    const oldDuration = item.provider==='syntex' && available?.catalog &&
      !tariffDurationsForVariant(available).includes(Number(item.duration));
    if (retiredExpense(item) || ((!available || oldDuration) && (item.units>0 || item.finance))) {
      const row = document.createElement('article');
      row.className = 'project-editor';
      row.dataset.id = item.id;
      row.innerHTML = `<div class="project-editor-head">
        <strong>Позиция ${index + 1} · ${esc(item.name || item.modelName || item.modelId)} · ${esc(item.variant || item.variantLabel || item.variantId)} · ${esc(item.duration)} с</strong>
        <button class="remove" type="button" aria-label="Удалить архивную позицию">${removeIcon}</button>
      </div><span class="muted">Архивная позиция. Сохранена цена на момент расчёта.</span>
      <div class="project-line-result"></div>`;
      bindEstimateRemoval(row,item,true);
      updateProjectLineResult(row,item);
      return row;
    }
    const model = getProjectModel(item);
    const variant = getProjectVariant(item, model);
    const providerModels = modelsForProvider(item.provider);
    const manualNeeded = variant?.billing?.type === 'manual_required' && !hasManualTokenTariff(model.id, variant.id, item.duration);
    const row = document.createElement('article');
    row.className = 'project-editor';
    row.dataset.id = item.id;
    row.innerHTML = `
      <div class="project-editor-head">
        <strong>Позиция ${index + 1}</strong>
        <button type="button" class="quiet to-actual">В расходы →</button>
        <button class="remove" type="button" aria-label="Удалить позицию">${removeIcon}</button>
      </div>
      <div class="project-editor-grid">
        <div class="field">
          <label>Провайдер</label>
          <select class="project-provider">
            ${providerOptions(item.provider)}
          </select>
        </div>
        <div class="field">
          <label>Модель</label>
          <select class="project-model">${providerModels.map(m => `<option value="${esc(m.id)}" ${m.id === model.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        </div>
        <div class="field project-wide">
          <label>Режим / качество</label>
          <select class="project-variant">${variantOptions(model, variant)}</select>
          ${variant.inputSeconds ? `<label>Суммарная длина видеовхода<select class="project-ref">${referenceOptions(model, variant)}</select></label>` : ''}
        </div>
        ${isFlashVideoVariant(model, variant) ? `<label class="discount-option project-wide"><input class="project-discount" type="checkbox" ${variant.id.endsWith('-full') ? '' : 'checked'}> Учитывать скидку</label>` : ''}
        <div class="field">
          <label>${esc(durationLabel(variant))}</label>
          ${projectDurationControl(item, variant)}
        </div>
        <div class="field">
          <label>Готовых видео</label>
          <div class="stepper">
            <button class="stepper-btn" type="button" data-stepper="qty" data-step="-1" aria-label="Уменьшить количество готовых видео">−</button>
            <input class="project-qty" type="number" min="1" step="1" inputmode="numeric" value="${esc(item.qty)}" aria-label="Количество готовых видео">
            <button class="stepper-btn" type="button" data-stepper="qty" data-step="1" aria-label="Увеличить количество готовых видео">+</button>
          </div>
        </div>
        <div class="field">
          <label>Генераций на 1 готовое видео</label>
          <div class="stepper">
            <button class="stepper-btn" type="button" data-stepper="generations" data-step="-1" aria-label="Уменьшить число генераций на видео">−</button>
            <input class="project-generations-per-video" type="number" min="1" max="30" step="1" inputmode="numeric" value="${esc(item.generationsPerVideo)}" aria-label="Генераций на одно готовое видео">
            <button class="stepper-btn" type="button" data-stepper="generations" data-step="1" aria-label="Увеличить число генераций на видео">+</button>
          </div>
        </div>
        <div class="field ${manualNeeded ? '' : 'hidden'} project-manual-field">
          <label>Кредитов или токенов за генерацию</label>
          <input class="project-manual" type="number" min="0.01" step="0.01" value="${manualNeeded ? esc(item.manualUnits || '') : ''}" placeholder="Указать расход">
        </div>
      </div>
      <div class="project-line-result"></div>`;

    updateProjectLineResult(row,item);
    if(studio)row.querySelector('.to-actual').addEventListener('click',()=>studio.intoDraft(item));
    bindEstimateRemoval(row,item);

    row.querySelector('.project-provider').addEventListener('change', event => {
      item.provider = event.target.value;
      const saved = savedProjectSelection(item.provider);
      const nextModel = modelsForProvider(item.provider).find(model => model.id === saved.modelId) || modelsForProvider(item.provider)[0];
      item.modelId = nextModel.id;
      const nextVariant = freshVariant(nextModel,saved.variantId);
      item.variantId = nextVariant.id;
      if(saved.inputs?.length)item.inputs=[...saved.inputs];
      item.duration = initialDurationForVariant(nextVariant, saved.duration);
      item.manualUnits = '';
      recalcProjectItem(item,true);
      rememberProjectSelection(item);
      saveLocal();
      renderProject();
    });

    row.querySelector('.project-model').addEventListener('change', event => {
      const retainedDuration = item.duration;
      item.modelId = event.target.value;
      settings.lastProjectModelByProvider[item.provider] = item.modelId;
      const nextModel = getProjectModel(item);
      item.variantId = nextModel.variants[0].id;
      item.duration = initialDurationForVariant(nextModel.variants[0], retainedDuration);
      item.manualUnits = '';
      recalcProjectItem(item,true);
      rememberProjectSelection(item);
      saveLocal();
      renderProject();
    });

    row.querySelector('.project-ref')?.addEventListener('change', event => {
      const select = row.querySelector('.project-variant');
      select.value = event.target.value;
      select.dispatchEvent(new Event('change'));
    });
    row.querySelector('.project-variant').addEventListener('change', event => {
      const retainedDuration = item.duration;
      item.variantId = event.target.value;
      const nextVariant = getProjectVariant(item);
      item.duration = initialDurationForVariant(nextVariant, retainedDuration);
      item.manualUnits = '';
      recalcProjectItem(item,true);
      rememberProjectSelection(item);
      saveLocal();
      renderProject();
    });

    row.querySelector('.project-discount')?.addEventListener('change', event => {
      item.variantId = flashDiscountVariant(item.variantId, event.target.checked);
      recalcProjectItem(item,true);
      rememberProjectSelection(item);
      saveLocal();
      renderProject();
    });

    const durationRange = row.querySelector('.project-duration-range');
    const durationOutput = row.querySelector('.project-duration-value');
    durationRange.addEventListener('input', event => {
      item.duration = durationFromSlider(event.target);
      durationOutput.textContent = `${item.duration} сек`;
      const saved = settings.syntexManualUnits?.[manualKeyFor(item.modelId, item.variantId, item.duration)];
      item.manualUnits = Number(saved) > 0 ? Number(saved) : '';
      const manual = row.querySelector('.project-manual');
      if (manual) manual.value = item.manualUnits || '';
      rememberProjectSelection(item);
      recalcProjectItem(item,true);
      saveLocal();
      renderTotals();
      updateProjectLineResult(row, item);
    });

    row.querySelector('.project-qty').addEventListener('input', event => {
      item.qty = Math.max(1, Math.round(Number(event.target.value) || 1));
      saveLocal();
      recalcProjectItem(item);
      renderTotals();
      updateProjectLineResult(row, item);
    });

    row.querySelector('.project-generations-per-video').addEventListener('input', event => {
      item.generationsPerVideo = Math.max(1, Math.min(30, Math.round(Number(event.target.value) || 1)));
      saveLocal();
      recalcProjectItem(item);
      renderTotals();
      updateProjectLineResult(row, item);
    });

    row.querySelectorAll('.stepper-btn').forEach(button => button.addEventListener('click', () => {
      const step = Number(button.dataset.step) || 0;
      if (button.dataset.stepper === 'qty') {
        item.qty = Math.max(1, item.qty + step);
        row.querySelector('.project-qty').value = item.qty;
      } else {
        item.generationsPerVideo = Math.max(1, Math.min(30, item.generationsPerVideo + step));
        row.querySelector('.project-generations-per-video').value = item.generationsPerVideo;
      }
      recalcProjectItem(item);
      saveLocal();
      renderTotals();
      updateProjectLineResult(row, item);
    }));

    const manualInput = row.querySelector('.project-manual');
    if (manualInput) {
      manualInput.addEventListener('change', event => {
        const n = Number(String(event.target.value).replace(',', '.'));
        item.manualUnits = n > 0 ? n : '';
        if (n > 0) settings.syntexManualUnits[manualKeyFor(item.modelId, item.variantId, item.duration)] = n;
        recalcProjectItem(item,true);
        saveLocal();
        saveTariffSettings();
        renderProject();
      });
    }

    return row;
  }

  function updateProjectLineResult(row, item) {
    const box = row.querySelector('.project-line-result');
    if (!box) return;
    if (item.calcError) {
      box.className = 'project-line-result has-error';
      box.innerHTML = `<span>⚠ ${esc(item.calcError)}</span>`;
      return;
    }
    box.className = 'project-line-result';
    const rowBase = item.rub * item.qty;
    const rowExtraCount = item.qty * (item.generationsPerVideo - 1);
    const rowExtra = item.rub * rowExtraCount;
    const rowGenerationCount = item.qty * item.generationsPerVideo;
    box.innerHTML = `<span>${fmtMoney(item.rub)} / генерация</span><span>Готовые: ${item.qty} шт. · ${fmtMoney(rowBase)}</span><span>Повторы: ${rowExtraCount} шт. · ${fmtMoney(rowExtra)}</span><strong>Всего ${rowGenerationCount} генераций: ${fmtMoney(rowBase + rowExtra)}</strong>${calculationNoteMarkup(item.calculationNote)}${retiredExpense(item)?'':syntexCompareMarkup('project-syntex-compare')}`;
    bindInlineSyntexComparison(box, () => compareProjectItem(item,rowGenerationCount));
  }

  function renderProjectMeta() {
    if (!$('laborPerVideoRub')) return;
    const costOnly = projectMeta.costOnly===true;
    const fixed = projectMeta.priceMode==='fixed' || projectMeta.priceMode==='custom';
    $('costOnly').checked = costOnly;
    $('costOnly').disabled = activeProject()?.status==='completed';
    $('estimateTab').hidden = costOnly;
    $('planAndActual').hidden = costOnly;
    $('costOutcome').hidden = !costOnly;
    $('personalImagesToggle').hidden = !costOnly || activeProject()?.status==='completed';
    $('personalImagePrice').hidden = !costOnly;
    $('includeActualImages').checked = projectMeta.includeImages;
    $('actualImageUnitRub').value = projectMeta.imageUnitRub;
    $('laborPerVideoRub').value = projectMeta.laborPerVideoRub;
    $('priceModeCalculated').checked = !fixed;
    $('priceModeCustom').checked = fixed;
    $('customQuotedPrice').value = projectMeta.customQuotedPrice || '';
    $('priceRounding').value = projectMeta.priceRounding;
    $('perVideoField').hidden = fixed;
    $('roundingField').hidden = projectMeta.priceMode==='fixed';
    $('calculateWorkPrice').hidden = fixed || projectMeta.showWorkPrice;
    $('customPriceField').classList.toggle('hidden', !fixed);
    $('paymentHint').textContent = !fixed ? 'Цена для заказчика = смета + доплата за каждое готовое видео.' :
      projectMeta.priceMode==='custom' ? 'Сохранены прежние условия и округление. При вводе новой суммы она станет точной ценой за весь проект.' :
      'Вся оплата от заказчика. Генерации и изображения вычитаются из этой суммы.';
    $('includeImages').checked = projectMeta.includeImages;
    $('plannedImages').value = projectMeta.plannedImages;
    $('actualImages').value = projectMeta.actualImages;
    $('imageUnitRub').value = projectMeta.imageUnitRub;
    $('imageEstimateFields').classList.toggle('hidden', !projectMeta.includeImages);
    $('actualImageFields').classList.toggle('hidden', !projectMeta.includeImages);
  }

  function actualModelForDraft() {
    const models = modelsForProvider(actualDraft.provider);
    return models.find(model => model.id === actualDraft.modelId) || models[0];
  }

  function actualVariantForDraft(model = actualModelForDraft()) {
    return model?.variants.find(variant => variant.id === actualDraft.variantId) || model?.variants?.[0];
  }

  function syncActualManualFromStored() {
    const model = actualModelForDraft();
    const variant = actualVariantForDraft(model);
    if (!model || !variant) return;
    const needed = variant.billing?.type === 'manual_required' && !hasManualTokenTariff(model.id, variant.id, actualDraft.duration);
    $('actualManualField').classList.toggle('hidden', !needed);
    if (!needed) {
      actualDraft.manualUnits = '';
      $('actualManualUnits').value = '';
      return;
    }
    const saved = settings.syntexManualUnits?.[manualKeyFor(model.id, variant.id, actualDraft.duration)];
    if (!(Number(actualDraft.manualUnits) > 0)) actualDraft.manualUnits = Number(saved) > 0 ? Number(saved) : '';
    $('actualManualUnits').value = actualDraft.manualUnits || '';
  }

  function renderActualDraft() {
    if (!pricing || !$('actualProvider')) return;
    actualDraft.provider = safeProvider(actualDraft.provider);
    $('actualProvider').innerHTML = providerOptions(actualDraft.provider);
    if (!actualDraft.modelId) {
      const saved = settings.lastActualSelectionByProvider?.[actualDraft.provider] || savedProjectSelection(actualDraft.provider);
      Object.assign(actualDraft, saved);
      studio?.restore('actual',saved.inputs,freshVariant(actualModelForDraft(),saved.variantId));
    }
    $('actualProvider').value = actualDraft.provider;

    const models = modelsForProvider(actualDraft.provider);
    const model = models.find(item => item.id === actualDraft.modelId) || models[0];
    if (!model) return;
    actualDraft.modelId = model.id;
    $('actualModel').innerHTML = models.map(item => `<option value="${esc(item.id)}" ${item.id === model.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('');

    const variant = freshVariant(model,actualDraft.variantId);
    actualDraft.variantId = variant.id;
    $('actualVariant').innerHTML = variantOptions(model, variant);
    setReferenceOptions('actual', model, variant);
    studio?.controls('actual',model,variant);
    updateFlashDiscount('actualDiscountField', 'actualDiscount', model, variant);

    actualDraft.duration = configureDurationSlider($('actualDurationRange'), $('actualDurationValue'), variant, actualDraft.duration || 5);
    syncActualManualFromStored();
    renderActualDraftResult();
  }

  function renderActualDraftResult() {
    if (!pricing || !$('actualDraftResult')) return;
    const model = actualModelForDraft();
    const variant = actualVariantForDraft(model);
    if (!model || !variant) return;
    try {
      const result = window.AIVideoCalculator.calculateSelection(pricing, settings, model.id, variant.id, actualDraft.duration, actualDraft.manualUnits, studio?.inputs('actual',variant));
      $('actualDraftResult').className = 'actual-draft-result ready';
      const detail = result.pricingMode === 'manual_tokens_per_second'
        ? `Ручной тариф ${fmtNum(result.manualTokensPerSecond, 2)} токенов / сек · ${actualDraft.duration} сек`
        : `${fmtNum(result.units, 2)} ${pricing.providers[model.provider].unit === 'credits' ? 'credits' : 'токенов'} · ${actualDraft.duration} сек`;
      $('actualDraftResult').innerHTML = `<span>${detail}${result.calculationNote ? `<br>${esc(result.calculationNote)}` : ''}</span><strong>${fmtMoney(result.rub)}</strong>${syntexCompareMarkup('actual-draft-syntex')}`;
      bindInlineSyntexComparison($('actualDraftResult'), () => syntexComparison(model.id,variant.id,actualDraft.duration,1,actualDraft.manualUnits,studio?.inputs('actual',variant)));
      $('addActualGeneration').disabled = false;
      studio?.showResult('actual',result);
    } catch (error) {
      $('actualDraftResult').className = 'actual-draft-result has-error';
      $('actualDraftResult').textContent = '⚠ ' + error.message;
      $('addActualGeneration').disabled = true;
      studio?.showResult('actual',null);
    }
  }

  function financeDetails(item) {
    const f=item.finance;
    if (!f) return '';
    const pack=f.packageCurrency
      ? fmtNum(f.packagePrice,8)+' '+esc(f.packageCurrency)+' / '+fmtNum(f.packageCredits,4)+(item.provider==='syntex'?' ток.':' кр.')
      : 'Нет исходных параметров пакета';
    return '<details class="finance-details"><summary>Стоимость при записи</summary>'+
      '<div>'+esc(f.packageName)+' · '+pack+'</div>'+
      (f.legacy ? '' : '<div>USD/RUB '+fmtNum(f.usdRub,8)+' · USD/SEK '+fmtNum(f.usdSek,8)+'</div>'+
        '<div>'+(f.packageCurrency==='RUB'?'Рублёвый пакет без надбавки':markupLabel(f)+' · курс '+fixed(f.effectiveUsdRub,4)+' ₽')+'</div>')+
      '<div>'+fixed(f.unitRub,6)+' ₽ за единицу · '+asRub(f.rub)+'</div>'+
      '<div>'+(f.operation==='reprice'?'Пересчитано':f.operation==='repeat'?'Повтор расхода':'Записано')+' · '+dateTime(f.recordedAt)+'</div></details>';
  }

  let pendingReprice = null;
  function repriceItems() {
    return (projectMeta.costOnly ? actualItems : [...projectItems,...actualItems])
      .filter(i=>canUseProvider(i.provider) && pricing.providers[i.provider] && i.units>0);
  }
  function openReprice() {
    const project=activeProject();
    if (!project) return;
    const ids=[...new Set(repriceItems().map(t=>t.provider))];
    if (!ids.length) { alert('Нет строк для пересчёта. Архивные тарифы не пересчитываются.'); return; }
    $('repriceTitle').textContent=project.name;
    $('repriceProvider').innerHTML=ids.map(id=>'<option value="'+esc(id)+'">'+esc(pricing.providers[id].name)+'</option>').join('');
    $('repriceScope').value=projectMeta.costOnly?'actual':'both';
    $('repriceScope').disabled=Boolean(projectMeta.costOnly);
    fillRepricePackages();
    $('repriceDialog').showModal();
  }

  function fillRepricePackages() {
    const id=$('repriceProvider').value;
    const pack=calc.readPackage(id,settings,pricing);
    const options=packageProviders.includes(id) ? Object.entries(packageUi(id).presets) : [];
    const presetLabel=p=>fmtNum(p.price,8)+' '+p.currency+' / '+fmtNum(p.units,4);
    $('repricePlan').innerHTML='<option value="current">Текущий · '+presetLabel(pack)+'</option>'+options.filter(([key])=>key!==pack.preset)
      .map(([preset,p])=>'<option value="'+esc(preset)+'">'+esc(packageName(id,{preset}).split(' · ').slice(1).join(' · '))+' · '+presetLabel({...p,currency:presetCurrency(id,p)})+'</option>').join('');
    previewReprice();
  }

  function proposedChange() {
    const p=activeProject(),id=$('repriceProvider').value, key=$('repricePlan').value;
    const preset=key==='current'?null:packageUi(id).presets[key];
    const pack=preset ? {...preset,currency:presetCurrency(id,preset),preset:key} : calc.readPackage(id,settings,pricing);
    const scope=$('repriceScope').value;
    const basis={...p,items:projectItems,actualItems,meta:projectMeta};
    const stamp=JSON.stringify([projectLibraryEpoch,basis,id,pack,scope,calc.rates(settings)]);
    const at=new Date().toISOString();
    return {...calc.repriceProject(basis,id,pack,packageName(id,pack),settings,scope,at),pack,stamp,at};
  }

  function previewReprice() {
    pendingReprice=null;
    $('confirmReprice').disabled=true;
    try {
      const result=proposedChange();
      const {pack,before,after,count,skipped}=result;
      const cost=calc.packageCost(pack,settings);
      const rows=before.costOnly ? [['Расходы','actualCost']] : [['Смета','estimateCost'],['Расходы','actualCost']];
      if (before.hasPrice) rows.push(['Цена заказчику','quotedPrice'],['Прибыль','actualProfit']);
      $('repriceBasis').textContent=fixed(cost.unitRub,6)+' ₽ за единицу · '+(pack.currency==='RUB'?'без надбавки':'курс '+fixed(cost.effectiveUsdRub,4)+' ₽/$');
      $('repriceLines').innerHTML=rows.map(([title,k])=>{
        const delta=after[k]-before[k];
        const cell = (value, prefix='')=>'<td class="'+(k==='actualProfit' && value<0?'negative-value':'')+'">'+prefix+asRub(value)+'</td>';
        return '<tr><th scope="row">'+title+'</th>'+cell(before[k])+cell(after[k])+cell(delta,delta>0?'+':'')+'</tr>';
      }).join('');
      $('repriceStatus').textContent=(count?'Строк к изменению — '+count+'.':'Изменений нет.')+(skipped?' Пропущено строк без расхода кредитов — '+skipped+'.':'');
      pendingReprice=result.stamp;
      $('confirmReprice').disabled=!count;
    } catch (e) {
      $('repriceLines').textContent='';
      $('repriceStatus').textContent=e.message;
    }
  }

  function confirmReprice() {
    if (!pendingReprice || !activeProject()) return;
    try {
      const update=proposedChange();
      if (update.stamp!==pendingReprice) {
        previewReprice();
        $('repriceStatus').textContent='Данные изменились. Проверьте обновлённые суммы перед подтверждением.';
        return;
      }
      if (!update.count || !confirm('Применить пересчёт в проекте «'+update.project.name+'»? Изменится строк — '+update.count+'. Предыдущие суммы останутся в истории этих строк.')) return;
      const updated={...update.project,updatedAt:update.at};
      const next=projects.map(p=>p.id===updated.id?updated:p);
      window.AIVideoProjectStore.save(next,activeProjectId);
      projects=next;
      projectMutationVersions.set(updated.id,(projectMutationVersions.get(updated.id)||0)+1);
      loadActiveProjectState();
      scheduleActiveProjectSync();
      pendingReprice=null;
      $('repriceDialog').close();
      renderProject();
    } catch(e) { $('repriceStatus').textContent='Ошибка сохранения. '+e.message; }
  }

  function addActualGeneration() {
    if (activeProject()?.status !== 'active') return;
    const model = actualModelForDraft();
    const variant = actualVariantForDraft(model);
    if (!model || !variant) return;
    if (variant.catalog?.promo && !offerOpen()) { renderActualDraft();alert('Срок акции истёк. Проверьте стоимость перед записью.');return; }
    try {
      const result = window.AIVideoCalculator.calculateSelection(pricing, settings, model.id, variant.id, actualDraft.duration, actualDraft.manualUnits, studio?.inputs('actual',variant));
      if (result.pricingMode !== 'manual_tokens_per_second' && variant.billing?.type === 'manual_required' && Number(actualDraft.manualUnits) > 0) {
        settings.syntexManualUnits[manualKeyFor(model.id, variant.id, actualDraft.duration)] = Number(actualDraft.manualUnits);
      }
      const recordedAt = new Date().toISOString();
      settings.lastActualProvider=model.provider;
      settings.lastActualSelectionByProvider ||= {};
      settings.lastActualSelectionByProvider[model.provider]={modelId:model.id,variantId:variant.id,duration:result.duration,inputs:studio?.inputs('actual',variant)||[]};
      const record = {
        id: 'a-' + Date.now() + '-' + Math.random().toString(16).slice(2),
        provider: model.provider,
        modelId: model.id,
        modelName: model.name,
        variantId: variant.id,
        variantLabel: variant.label,
        ...(variant.inputSeconds ? {inputs:studio?.inputs('actual',variant)||[variant.inputSeconds]} : {}),
        duration: result.duration,
        units: result.units,
        unitRub: result.unitRub,
        rub: result.rub,
        usdRub: settings.usdRub,
        pricingMode: result.pricingMode,
        ...(result.calculationNote ? {calculationNote:result.calculationNote} : {}),
        manualTokensPerSecond: result.manualTokensPerSecond || 0,
        recordedAt
      };
      const pack = calc.readPackage(record.provider, settings, pricing);
      record.finance = calc.financeSnapshot(record, settings, pack, packageName(record.provider, pack), recordedAt);
      actualItems.push(record);
      studio?.undo(record);
      saveLocal();
      renderActualList();
      renderTotals();
    } catch (error) {
      $('actualDraftResult').className = 'actual-draft-result has-error';
      $('actualDraftResult').textContent = '⚠ ' + error.message;
    }
  }

  function renderActualList() {
    if (!$('actualList')) return;
    studio?.last();
    $('actualEmpty').classList.toggle('hidden', actualItems.length > 0);
    const unitFor = provider => provider === 'kling' || provider === 'dreamina' ? 'кр.' : 'ток.';
    $('actualList').innerHTML = actualItems.map((item, index) => {
      const archived=retiredExpense(item);
      return `
      <article class="actual-item${archived?' retired':''}" data-id="${esc(item.id)}">
        <div class="actual-index">${index + 1}</div>
        <div class="actual-copy">
          <strong>${esc(item.modelName || item.modelId)}</strong>
          <span>${esc(item.variantLabel || item.variantId)} · ${fmtNum(item.duration, 2)} сек · ${fmtNum(item.units, 2)} ${unitFor(item.provider)}</span>
          ${calculationNoteMarkup(item.calculationNote)}
          ${financeDetails(item)}
        </div>
        <div class="actual-cost"><strong>${fmtMoney(item.rub)}</strong>${archived?'':syntexCompareMarkup('actual-syntex-compare')}</div>
        <button class="actual-action actual-repeat" ${archived?'hidden disabled':''} type="button" title="Повторить" aria-label="Повторить фактическую генерацию">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
        </button>
        <button class="actual-action actual-remove" type="button" title="Удалить" aria-label="Удалить фактическую генерацию">
          ${removeIcon}
        </button>
      </article>`;
    }).join('');

    $('actualList').querySelectorAll('.actual-item').forEach(row => {
      const item = actualItems.find(value => value.id === row.dataset.id);
      if (item) bindInlineSyntexComparison(row, () => compareProjectItem(item,1));
    });

    $('actualList').querySelectorAll('.actual-repeat').forEach(button => {
      button.addEventListener('click', () => {
        const id = button.closest('.actual-item')?.dataset.id;
        const source = actualItems.find(item => item.id === id);
        if (!source || retiredExpense(source) || activeProject()?.status !== 'active') return;
        const recordedAt = new Date().toISOString();
        actualItems.push({
          ...JSON.parse(JSON.stringify(source)),
          id: 'a-' + Date.now() + '-' + Math.random().toString(16).slice(2),
          recordedAt,
          finance: calc.repeatSnapshot(source, recordedAt)
        });
        studio?.undo(actualItems.at(-1));
        saveLocal();
        renderActualList();
        renderTotals();
      });
    });

    $('actualList').querySelectorAll('.actual-remove').forEach(button => {
      button.addEventListener('click', () => {
        const id = button.closest('.actual-item')?.dataset.id;
        if (activeProject()?.status !== 'active') return;
        const index=actualItems.findIndex(x=>x.id===id);
        if(index<0)return;
        studio?.undo(actualItems[index],index);
        actualItems = actualItems.filter(item => item.id !== id);
        saveLocal();
        renderActualList();
        renderTotals();
      });
    });
  }

  function renderProject() {
    if (!pricing) return;
    $('projectPrivateContent').classList.toggle('hidden', !projectAccess);
    $('createProject').classList.toggle('hidden', !projectAccess);
    if (!projectAccess) return;
    renderProjectHistory();
    const hasProject = Boolean(activeProject());
    $('projectEmpty').classList.toggle('hidden', hasProject);
    if (!hasProject) {
      $('projectEmpty').textContent = projects.some(project => !project.deletedAt)
        ? 'Выберите активный проект или откройте завершённый проект для просмотра.'
        : 'Сохранённых проектов пока нет. Нажми «Новый проект», введи название и начни расчёт.';
    }
    $('projectBuilder').classList.toggle('hidden', !hasProject);

    if (!hasProject) { studio?.project();return; }
    $('activeProjectName').textContent = activeProject().name;
    $('activeProjectUpdated').textContent = `Изменён ${formatProjectDate(activeProject().updatedAt)}`;
    renderProjectMeta();
    const list = $('projectList');
    list.innerHTML = '';
    if (!projectMeta.costOnly && activeProject().status !== 'completed') projectItems.forEach((item, index) => list.appendChild(projectRow(item, index)));
    renderActualDraft();
    renderActualList();
    renderTotals();
    renderProjectCompletionState();
    studio?.project();
  }

  function renderProjectCompletionState() {
    const project = activeProject();
    if (!project) return;
    const completed = project.status === 'completed';
    const builder = $('projectBuilder');
    builder.classList.toggle('project-builder-completed', completed);
    const overview = $('completedOverview');
    overview.classList.toggle('hidden', !completed);
    if (completed) renderCompletedOverview();
    $('activeProjectStatus').textContent = completed ? 'Завершённый проект' : 'Открытый черновик';
    $('activeProjectUpdated').textContent = completed
      ? `Завершён ${formatProjectDate(project.completedAt)}`
      : `Изменён ${formatProjectDate(project.updatedAt)}`;
    $('renameProject').classList.toggle('hidden', completed);
    $('completeProject').textContent = completed ? 'Вернуть в работу' : 'Завершить проект';
    $('completeProject').className = completed ? 'btn secondary complete-project-btn' : 'btn complete-project-btn';

    if (completed) {
      $('estimateDetails').open = false;
      $('actualExpenses').open = false;
      builder.querySelectorAll('input, select, button').forEach(control => {
        if (control.dataset.stage || control.dataset.help || control.id === 'repriceProject' || control.id === 'completeProject' || control.id === 'closeProject' || control.id === 'newProjectFromWorkspace' || control.classList.contains('syntex-compare') || control.disabled) return;
        control.disabled = true;
        control.dataset.completionDisabled = 'true';
      });
    } else {
      builder.querySelectorAll('[data-completion-disabled="true"]').forEach(control => {
        control.disabled = false;
        delete control.dataset.completionDisabled;
      });
    }
  }

  function renderCompletedOverview() {
    if (activeProject()?.status !== 'completed') return;
    const totals = window.AIVideoCalculator.calculateProject(projectItems, projectMeta, actualItems);
    const summary = totals.hasPrice ? [['Цена заказчику', totals.quotedPrice], ['Себестоимость', totals.actualCost], ['Прибыль', totals.actualProfit]]
      : [['Себестоимость', totals.actualCost]];
    $('completedOverview').innerHTML = summary
      .map(([label, value]) => `<div class="metric"><span>${label}</span><strong class="${value<0?'negative-value':''}">${fmtMoney(value)}</strong></div>`).join('');
  }

  function formatProjectDate(value) {
    const date = new Date(value || Date.now());
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  function renderProjectHistory() {
    const visibleProjects = projects.filter(project => !project.deletedAt);
    const count = visibleProjects.length;
    const ending = count % 100 >= 11 && count % 100 <= 14 ? 'проектов' : count % 10 === 1 ? 'проект' : count % 10 >= 2 && count % 10 <= 4 ? 'проекта' : 'проектов';
    $('projectCount').textContent = `${count} ${ending}`;
    $('projectHistory').classList.toggle('hidden', count === 0);
    const activeProjects = visibleProjects.filter(project => project.status !== 'completed');
    const completedProjects = visibleProjects.filter(project => project.status === 'completed');
    $('activeProjectCount').textContent = String(activeProjects.length);
    $('completedProjectCount').textContent = String(completedProjects.length);
    $('activeProjectsGroup').classList.toggle('hidden', activeProjects.length === 0);
    $('completedProjectsGroup').classList.toggle('hidden', completedProjects.length === 0);
    if (!activeProject() && count) $('projectHistory').open = true;

    const renderGroup = (listId, group) => {
      const list = $(listId);
      list.innerHTML = '';
      [...group]
        .sort((a, b) => new Date(b.completedAt || b.updatedAt) - new Date(a.completedAt || a.updatedAt))
        .forEach(project => {
        const totals = window.AIVideoCalculator.calculateProject(project.items || [], project.meta || defaultProjectMeta(), project.actualItems || []);
        const completed = project.status === 'completed';
        const card = document.createElement('article');
        card.className = 'history-item' + (project.id === activeProjectId ? ' active' : '') + (completed ? ' completed' : '');
        card.innerHTML = `
          <div class="history-copy">
            <strong>${esc(project.name)}</strong>
            <span>${completed ? 'Завершён ' + formatProjectDate(project.completedAt) : 'Изменён ' + formatProjectDate(project.updatedAt)} · ${totals.costOnly ? 'По себестоимости' : 'Смета · '+(project.items || []).length} · Записей · ${(project.actualItems || []).length}</span>
          </div>
          <div class="history-finance">
            ${totals.costOnly ? '' : `<div><span>Смета</span><strong>${fmtMoney(totals.estimateCost)}</strong></div>`}
            ${totals.hasPrice && (project.meta?.showWorkPrice || totals.priceMode==='fixed') ? `<div class="client-price"><span>Заказчику</span><strong>${fmtMoney(totals.quotedPrice)}</strong></div>` : ''}
            <div><span>${totals.costOnly?'Себестоимость':'Факт'}</span><strong>${fmtMoney(totals.actualCost)}</strong></div>
            ${totals.hasPrice ? `<div class="profit"><span>Прибыль</span><strong class="${totals.actualProfit<0?'negative-value':''}">${fmtMoney(totals.actualProfit)}</strong></div>` : ''}
          </div>
          <div class="history-actions">
            <button class="btn secondary history-open" type="button" aria-label="${completed ? 'Посмотреть' : 'Открыть'} проект ${esc(project.name)}" ${project.id === activeProjectId ? 'disabled' : ''}>${project.id === activeProjectId ? 'Открыт' : completed ? 'Посмотреть' : 'Открыть'}</button>
            <button class="history-delete" type="button" aria-label="Удалить проект ${esc(project.name)}">${removeIcon}</button>
          </div>`;
        card.querySelector('.history-open').addEventListener('click', () => openSavedProject(project.id));
        card.addEventListener('click', event => {
          if (event.target.closest('button, a, input, select, textarea, summary') || event.defaultPrevented) return;
          const selection = window.getSelection?.();
          if (selection && !selection.isCollapsed && card.contains(selection.anchorNode)) return;
          openSavedProject(project.id);
        });
        card.querySelector('.history-delete').addEventListener('click', () => deleteSavedProject(project.id));
        list.appendChild(card);
      });
    };

    renderGroup('activeProjectList', activeProjects);
    renderGroup('completedProjectList', completedProjects);
    studio?.history();
  }

  function renderTotals() {
    if (!pricing) return;
    $('repriceProject').disabled = !repriceItems().length;
    $('estimateSyntexComparison')?.classList.add('hidden');
    $('actualSyntexComparison')?.classList.add('hidden');
    $('compareEstimateSyntex')?.setAttribute('aria-expanded', 'false');
    $('compareActualSyntex')?.setAttribute('aria-expanded', 'false');
    const totals = window.AIVideoCalculator.calculateProject(projectItems, projectMeta, actualItems);
    $('baseTotal').textContent = fmtMoney(totals.base);
    $('retryTotal').textContent = fmtMoney(totals.reserve);
    $('grandTotal').textContent = fmtMoney(totals.estimateCost);
    $('baseCount').textContent = `${totals.plannedGenerations} шт.`;
    $('retryCount').textContent = `${totals.extraGenerations} шт.`;
    $('grandCount').textContent = `${totals.totalGenerations} генераций`;
    $('estimateSummary').textContent = fmtMoney(totals.estimateCost);

    $('plannedImageCost').textContent = fmtMoney(totals.plannedImageCost);
    $('estimateImageTotal').textContent = fmtMoney(totals.plannedImageCost);
    $('estimateImageCount').textContent = totals.includeImages ? `${totals.plannedImages} × ${fmtMoney(projectMeta.imageUnitRub)}` : 'выключено';

    const showPrice = totals.hasPrice && (projectMeta.showWorkPrice || totals.priceMode==='fixed');
    const fixed = totals.priceMode==='fixed' || totals.priceMode==='custom' && totals.customQuotedPrice>0;
    $('projectBalance').hidden = !fixed || !showPrice;
    $('projectBalance').textContent = showPrice && fixed ?
      (totals.actualProfit<0?'Сверх бюджета':'Остаток')+' · '+fmtMoney(totals.actualProfit) : '';
    $('projectBalance').classList.toggle('negative-value',totals.actualProfit<0);
    if (showPrice) {
      $('workPriceResult').classList.remove('hidden');
      $('workPrice').textContent = fmtMoney(totals.quotedPrice);
      $('activeProjectPrice').textContent = 'Цена для заказчика · ' + fmtMoney(totals.quotedPrice);
      $('activeProjectPrice').classList.remove('hidden');
      $('workPriceLabel').textContent = fixed ? 'Фиксированная цена' : 'Цена для заказчика';
      const source = fixed ? 'После расходов по смете останется '+fmtMoney(totals.plannedProfit) :
        'Смета '+fmtMoney(totals.estimateCost)+' + '+totals.readyVideos+' × '+fmtMoney(totals.laborPerVideoRub);
      const rounding = totals.priceRounding === 'up' ? ' · округлено вверх до 100 ₽' : totals.priceRounding === 'down' ? ' · округлено вниз до 100 ₽' : '';
      $('workPriceMeta').textContent = source+rounding;
      $('workPriceMeta').classList.toggle('negative-value',totals.plannedProfit<0);
    } else {
      $('workPriceResult').classList.add('hidden');
      $('activeProjectPrice').classList.add('hidden');
    }

    studio?.totals(totals);
    $('actualSummary').textContent = fmtMoney(totals.actualCost);
    $('actualVideoTotal').textContent = fmtMoney(totals.actualVideoCost);
    $('actualVideoCount').textContent = `${totals.actualVideoGenerations} шт.`;
    $('actualImageCost').textContent = fmtMoney(totals.actualImageCost);
    $('actualImagesTotal').textContent = fmtMoney(totals.actualImageCost);
    $('actualImagesCount').textContent = totals.includeImages ? `${totals.actualImages} × ${fmtMoney(projectMeta.imageUnitRub)}` : 'выключено';
    $('actualTotal').textContent = fmtMoney(totals.actualCost);
    if (totals.costOnly) {
      $('costVideoLabel').textContent='Видеогенерации · '+totals.actualVideoGenerations;
      $('costVideos').textContent=fmtMoney(totals.actualVideoCost);
      $('costImageRow').hidden=!totals.includeImages;
      $('costImageLabel').textContent='Изображения · '+totals.actualImages;
      $('costImages').textContent=fmtMoney(totals.actualImageCost);
      $('costTotal').textContent=fmtMoney(totals.actualCost);
      return;
    }
    $('compareEstimate').textContent = fmtMoney(totals.estimateCost);
    $('compareActual').textContent = fmtMoney(totals.actualCost);
    $('plannedProfit').textContent = totals.hasPrice ? fmtMoney(totals.plannedProfit) : '—';
    $('plannedProfit').classList.toggle('negative-value',totals.plannedProfit<0);
    const hasActual = totals.actualVideoGenerations > 0 || (totals.includeImages && totals.actualImages > 0);
    if (!hasActual) {
      $('varianceLabel').textContent = 'Отклонение';
      $('varianceValue').textContent = '—';
      $('varianceValue').className = '';
      $('actualProfit').textContent = '—';
      $('actualProfit').className = '';
      $('actualProfitMeta').textContent = totals.hasPrice ? 'Добавьте расходы, чтобы сравнить план и факт.' : 'Укажите цену проекта в смете.';
      return;
    }

    const varianceAbs = Math.abs(totals.variance);
    if (totals.variance > 0.005) {
      $('varianceLabel').textContent = 'Перерасход';
      $('varianceValue').textContent = fmtMoney(varianceAbs);
      $('varianceValue').className = 'negative-value';
    } else if (totals.variance < -0.005) {
      $('varianceLabel').textContent = activeProject()?.status==='completed' ? 'Экономия' : 'Экономия (пока)';
      $('varianceValue').textContent = fmtMoney(varianceAbs);
      $('varianceValue').className = 'positive-value';
    } else {
      $('varianceLabel').textContent = 'Отклонение';
      $('varianceValue').textContent = fmtMoney(0);
      $('varianceValue').className = '';
    }
    if (!totals.hasPrice) {
      $('actualProfit').textContent = '—';
      $('actualProfit').className = '';
      $('actualProfitMeta').textContent = 'Укажите фиксированную цену в смете.';
      return;
    }
    $('actualProfit').textContent = fmtMoney(totals.actualProfit);
    $('actualProfit').className = totals.actualProfit < 0 ? 'negative-value' : 'positive-value';
    $('actualProfitMeta').textContent = `${fixed ? 'Цена для заказчика' : 'Расчётная цена'} ${fmtMoney(totals.quotedPrice)} − текущий фактический расход ${fmtMoney(totals.actualCost)}.` + (activeProject()?.status==='completed' ? '' : ' До завершения проекта результат предварительный.');
  }

  function renderUnitPrices() {
    if (!pricing) return;
    packageProviders.forEach(renderPackagePreview);
  }

  function renderDataStatus(warning) {
    if (!pricing) return;
    const local = pricing.dreaminaCheck;
    $('dreaminaLocal').classList.toggle('hidden', !local);
    if (local) {
      const failed = local.failed || [];
      const summary = local.checked ? [
        'Dreamina · ' + formatProjectDate(local.checked),
        local.count + ' из ' + local.total + ' оценок',
        'Изменений с прошлой проверки: ' + local.changed.length,
        'Ошибок: ' + failed.length
      ].join(' · ') : '';
      $('dreaminaLocalStatus').textContent = [summary,local.warning].filter(Boolean).join(' · ');
      $('dreaminaLocalDetails').textContent = [
          ...(local.grid ? [
            'Проверяем минимум, максимум и каждые 5 с. Остальные длительности рассчитываем между соседними оценками.',
            'Для Omni Reference проверяем видео на 5, 10 и 15 с.',
            'Полных серий — ' + local.grid.complete + ' · с переменной ставкой — ' + local.grid.nonlinear.length,
            ...local.grid.nonlinear.map(([m,v,ds]) => m+' · '+v+' · отклонения на '+ds+' с'),
            ...local.grid.differences.map(([m,v,d,old,units]) => m+' · '+v+' · '+d+' с · расчёт '+old+' → оценка '+units)
          ] : []),
        ...(local.missing || []).map(m => 'Нет в каталоге · ' + m),
        ...failed.map(f => f.title + ' · цена неизвестна · ' + f.reason + (f.retained != null ? ' · сохранено ' + f.retained : '')),
        ...(local.changed || []).map(c => c.title + ' · ' + c.from + ' → ' + c.to),
        ...(local.changes || []).map(c => c.model + ' · ' + c.variant + ' · ' + c.duration + ' с · база ' + c.old + ' → ' + c.units),
        'Вне проверки: повышение Draft и постобработка.',
        'Нет сопоставления: ' + (local.unmapped || []).join(', ')
      ].join('\n');
    }
    $('dataStatus').textContent = `pricing.json: ${pricing.dataVersion} · ${pricing.updated} · источник загрузки: ${pricingSource}${warning ? ' · fallback: ' + warning : ''}`;
    renderUnitPrices();
  }

  function renderTariffReference() {
    if (!pricing) return;
    const rawDate = pricing.baseTariffDate || pricing.updated;
    const parsed = rawDate ? new Date(`${rawDate}T00:00:00`) : null;
    if ($('tariffHelpUpdated')) $('tariffHelpUpdated').textContent = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleDateString('ru-RU') : '—';
    if ($('tariffHelpSync')) {
      $('tariffHelpSync').textContent = cloudSession
        ? 'Вы вошли как владелец: пакеты, ручные тарифы и собственные сервисы синхронизируются через ваш профиль. Проекты синхронизируются отдельно в той же учётной записи.'
        : 'Без входа проекты, ручные тарифы и собственные сервисы хранятся только в этом браузере. Для переноса используйте экспорт и импорт JSON.';
    }
  }

  async function refreshPricing() {
    const button = $('refreshPricing');
    button.disabled = true;
    button.textContent = 'Обновляю…';
    try {
      const loaded = await window.AIVideoPricing.loadPricing(true);
      basePricing = await window.AIVideoPricing.localPricing(loaded.data);
      rebuildPricingWithCustomServices();
      pricingSource = loaded.source;
      renderDataStatus(loaded.warning);
      renderTariffReference();
      refreshProviderAccess();
      renderManualTariffEditor();
      renderModels();
      renderProject();
    } catch (error) {
      $('dataStatus').textContent = 'Не удалось обновить тарифы: ' + error.message;
    } finally {
      button.disabled = false;
      button.textContent = 'Загрузить базу тарифов заново';
    }
  }

  let lastFxAttempt = 0;
  let updatingRate = false;
  async function refreshRate(silent = false) {
    if (updatingRate) return;
    if (silent && (settings.manualRate || Date.now()-lastFxAttempt<3600000 || Date.now()-Date.parse(settings.rateUpdatedAt)<3600000)) return;
    if (dirtyForms.has('currency')) {
      if (!silent) setPackageSaveStatus('currency','Сначала сохраните введённые курсы и надбавку.','dirty');
      return;
    }
    if (!silent && settings.manualRate && !confirm('Заменить ручные курсы текущими и включить автообновление?')) return;
    const seq=++rateRequest, epoch=projectLibraryEpoch;
    const initialManual = settings.manualRate;
    const start=JSON.stringify(calc.rates(settings));
    updatingRate=true;
    lastFxAttempt=Date.now();
    $('refreshRate').disabled=true;
    $('quickRefreshRate').disabled=true;
    $('rateStatus').textContent='Получаем оба курса…';
    try {
      let pair;
      for (const [url,cbr] of [['https://open.er-api.com/v6/latest/USD',false],['https://www.cbr-xml-daily.ru/daily_json.js',true]]) {
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),9000);
        try {
          const result=await fetch(url,{cache:'no-store',signal:controller.signal});
          if(!result.ok) continue;
          pair=calc.marketPair(await result.json(),cbr);
          break;
        } catch { /* An incomplete pair cannot replace either saved rate. */ }
        finally { clearTimeout(timer); }
      }
      if (seq!==rateRequest || epoch!==projectLibraryEpoch || initialManual!==settings.manualRate || start!==JSON.stringify(calc.rates(settings))) {
        // A cancelled request must not suppress the next automatic update for an hour.
        lastFxAttempt=0;
        $('rateStatus').textContent='Настройки изменились во время запроса. Сохранены ваши значения.';
        return;
      }
      if (!pair) {
        $('rateStatus').textContent='Не удалось получить оба курса. Используем последнюю сохранённую пару.';
        return;
      }
      Object.assign(settings,pair,{manualRate:false,rateUpdatedAt:new Date().toISOString()});
      normalizePackageSettings();
      // Market data is a device cache, not a user edit. Do not mark the tariff set or project as newer.
      localStorage.setItem(STORAGE_KEY,JSON.stringify(settings));
      if (!silent) saveTariffSettings();
      hydrateSettings();
      renderHeadlineRate();
      refreshDisplayAmounts();
      $('rateStatus').textContent='Оба курса обновлены.';
    } finally {
      updatingRate=false;
      $('refreshRate').disabled=false;
      $('quickRefreshRate').disabled=false;
    }
  }

  function downloadJson(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 500);
  }

  function portableProvider(providerId) {
    const provider = pricing?.providers?.[providerId];
    if (!provider) return null;
    const models = pricing.models.filter(model => model.provider === providerId).map(model => ({
      key: model.id,
      name: model.name,
      variants: model.variants.map(variant => ({
        key: variant.id,
        name: variant.label,
        billing: JSON.parse(JSON.stringify(variant.billing || {}))
      })).filter(variant => variant.billing?.type && variant.billing.type !== 'manual_required')
    })).filter(model => model.variants.length);
    if (!models.length) return null;
    const customRow = settings.customTariffs?.find(row => row.providerId === providerId);
    return {
      key: customRow?.portableProviderKey || providerId,
      name: provider.name,
      tokenRub: window.AIVideoCalculator.unitPriceRub(providerId, settings, pricing),
      tokenCurrency: provider.package.currency, tokenPrice: provider.package.price / provider.package.units,
      appearance: 'custom',
      models
    };
  }

  function exportTariffs() {
    const providerIds = [...customProviderIds()];
    const providers = [...new Set(providerIds)].map(portableProvider).filter(Boolean);
    if (!providers.length) {
      $('dataStatus').textContent = 'Нет собственных тарифов для экспорта.';
      return;
    }
    downloadJson({
      type: 'ai-video-calc-tariffs',
      schemaVersion: 1,
      appVersion: '5.3',
      exportedAt: new Date().toISOString(),
      providers
    }, 'ai-video-calc-tariffs.json');
    $('dataStatus').textContent = `Файл тарифов подготовлен: ${providers.length} сервис(а). Проекты и данные аккаунта в него не включены.`;
  }

  function billingExample(billing) {
    if (!billing || typeof billing !== 'object') return null;
    if (billing.type === 'rate_per_second') {
      const units = Number(billing.unitsPerSecond);
      return units > 0 ? { duration: 1, units, unitsPerSecond: units } : null;
    }
    if (billing.type === 'fixed_generation') {
      const units = Number(billing.units);
      return units > 0 ? { duration: 1, units, unitsPerSecond: units } : null;
    }
    if (['duration_table', 'duration_curve'].includes(billing.type)) {
      const point = Object.entries(billing.unitsByDuration || {})
        .map(([duration, units]) => ({ duration: Number(duration), units: Number(units) }))
        .filter(item => item.duration > 0 && item.units > 0)
        .sort((a, b) => a.duration - b.duration)[0];
      return point ? { ...point, unitsPerSecond: point.units / point.duration } : null;
    }
    return null;
  }

  async function importTariffs(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.type !== 'ai-video-calc-tariffs' || Number(data.schemaVersion) !== 1 || !Array.isArray(data.providers)) {
        throw new Error('Это не файл тарифов AI VIDEO CALC');
      }
      if (data.providers.length > 50) throw new Error('В файле слишком много сервисов');
      settings.customTariffs ||= [];
      let imported = 0;
      for (const providerData of data.providers) {
        if (retiredTariff(providerData)) continue;
        const providerName = String(providerData?.name || '').trim().slice(0, 60);
        const tokenRub = Number(providerData?.tokenRub);
        const providerKey = String(providerData?.key || providerName).trim().slice(0, 120);
        if (!providerName || !providerKey || !(tokenRub > 0) || !Array.isArray(providerData.models)) continue;
        const previousRows = settings.customTariffs.filter(row => row.portableProviderKey === providerKey || row.providerId === providerKey);
        const providerId = previousRows[0]?.providerId || makeCustomId('custom-provider');
        settings.customTariffs = settings.customTariffs.filter(row => row.portableProviderKey !== providerKey);
        for (const modelData of providerData.models.slice(0, 200)) {
          const modelName = String(modelData?.name || '').trim().slice(0, 80);
          const modelKey = String(modelData?.key || modelName).trim().slice(0, 140);
          if (!modelName || !modelKey || !Array.isArray(modelData.variants)) continue;
          const previousModel = previousRows.find(row => row.portableModelKey === modelKey || row.modelId === modelKey);
          const modelId = previousModel?.modelId || makeCustomId('custom-model');
          for (const variantData of modelData.variants.slice(0, 300)) {
            const variantName = String(variantData?.name || '').trim().slice(0, 100);
            const variantKey = String(variantData?.key || variantName).trim().slice(0, 160);
            const billing = variantData?.billing && typeof variantData.billing === 'object' ? JSON.parse(JSON.stringify(variantData.billing)) : null;
            const example = billingExample(billing);
            if (!variantName || !variantKey || !example) continue;
            const previousVariant = previousRows.find(row => (row.portableModelKey === modelKey || row.modelId === modelKey) && (row.portableVariantKey === variantKey || row.variantId === variantKey));
            settings.customTariffs.push({
              id: previousVariant?.id || makeCustomId('custom-tariff'),
              providerId,
              providerName,
              tokenRub,
              tokenCurrency: ['SEK','RUB','USD'].includes(providerData.tokenCurrency) ? providerData.tokenCurrency : 'RUB',
              tokenPrice: Number(providerData.tokenPrice) > 0 ? Number(providerData.tokenPrice) : tokenRub,
              appearance: 'custom',
              portableProviderKey: providerKey,
              modelId,
              modelName,
              portableModelKey: modelKey,
              variantId: previousVariant?.variantId || makeCustomId('custom-variant'),
              variantName,
              portableVariantKey: variantKey,
              sourceDuration: example.duration,
              sourceUnits: example.units,
              unitsPerSecond: example.unitsPerSecond,
              billing,
              updatedAt: new Date().toISOString()
            });
            imported += 1;
          }
        }
      }
      if (!imported) throw new Error('В файле нет поддерживаемых тарифов');
      saveTariffSettings();
      rebuildPricingWithCustomServices();
      refreshProviderAccess();
      renderManualTariffEditor();
      renderTariffReference();
      setProvider(safeProvider(currentProvider), false);
      renderProject();
      $('dataStatus').textContent = `Импортировано тарифных режимов: ${imported}. Новые сервисы доступны в калькуляторе и проектах.`;
    } catch (error) {
      $('dataStatus').textContent = 'Не удалось загрузить тарифы: ' + error.message;
    }
    event.target.value = '';
  }

  function exportData() {
    syncActiveProjectState(false);
    const payload = {
      app: 'AI VIDEO CALC 5.3',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      settings,
      activeProjectId,
      projects
    };
    downloadJson(payload, 'ai-video-calc-v5.3-data.json');
  }

  async function importData(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (cloudSession) await synchronizeCloudProjects();
      const store = window.AIVideoProjectStore;
      const merged = store.mergeImportedProjects(projects, data, defaultProjectMeta());
      const added = merged.length - projects.length;
      const hasSettings = data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings);
      const older = hasSettings && (Date.parse(data.settings.sharedTariffsUpdatedAt) || 0) < (Date.parse(settings.sharedTariffsUpdatedAt) || 0);
      const useSettings = hasSettings && !older;
      if (!confirm('Добавить проектов — '+added+'. Существующие проекты и их суммы сохранятся. '+
        (useSettings ? 'Настройки будут восстановлены из копии.' : 'Текущие настройки сохранятся.'))) return;
      if (useSettings) mergeTariffSettings(data.settings);
      dirtyForms.clear();
      rebuildPricingWithCustomServices();
      store.save(merged,'');
      projects = merged;
      activeProjectId = '';
      loadActiveProjectState();
      if (useSettings) saveTariffSettings();
      if (cloudSession && added) await synchronizeCloudProjects();
      hydrateSettings();
      refreshProviderAccess();
      renderTariffReference();
      renderManualTariffEditor();
      renderHeadlineRate();
      renderManualUnits();
      renderResult();
      renderProject();
      renderUnitPrices();
    } catch (error) {
      alert('Не удалось импортировать JSON: ' + error.message);
    } finally { event.target.value = ''; }
  }

  function resetData() {
    if (!confirm('Сбросить локальные настройки и всю историю проектов на этом устройстве?')) return;
    localStorage.removeItem(STORAGE_KEY);
    window.AIVideoProjectStore.clear();
    location.reload();
  }

  document.addEventListener('DOMContentLoaded', () => init().catch(error => {
    $('dataStatus').textContent = 'Ошибка запуска: ' + error.message;
  }));
})();
