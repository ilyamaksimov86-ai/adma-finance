/* @fragment 0200 */
  const MODULE_TTL_MS = 60_000;
  const moduleLabels = {core:'Объекты и чеки', finance:'Финансы', masters:'Команда', operations:'Задачи и файлы', designers:'Дизайнеры', leads:'Заявки', knowledge:'База знаний'};
  const moduleState = Object.fromEntries(Object.keys(moduleLabels).map(name => [name, {status:'idle', promise:null, error:null, loadedAt:0}]));
  let renderedRoute = '', renderFrame = 0, filtersTouched = false, viewBehind = false;

  function routeModules() {
    const admin = canManageProjects();
    if (state.project) {
      switch(projectSection) {
        case 'overview': return admin ? ['finance'] : [];
        case 'finance': return admin && projectFinanceSection !== 'checks' ? ['finance'] : [];
        case 'schedule': return ['masters'];
        case 'team': return admin ? ['masters','designers','leads'] : ['masters'];
        case 'tasks': return admin ? ['operations','masters','finance'] : ['operations','masters'];
        case 'photos': case 'documents': return ['operations'];
        default: return [];
      }
    }
    if (!admin) return [];
    switch(state.tab) {
      case 'home': return ['finance','masters','operations','designers','leads'];
      case 'leads': case 'designers': return ['leads','designers'];
      case 'finance': case 'knowledge': case 'masters': return [state.tab];
      default: return [];
    }
  }

  function moduleLoader(name) {
    return ({core:loadCoreCloud, finance:loadFinanceCloud, masters:loadMastersCloud, operations:loadProjectOperationsCloud, designers:loadDesignersCloud, leads:loadLeadsCloud, knowledge:loadKnowledgeCloud})[name];
  }

  const isStale = entry => !entry.loadedAt || Date.now()-entry.loadedAt >= MODULE_TTL_MS;
  function ensureModule(name, force = false) {
    const entry = moduleState[name];
    if (!entry) return Promise.reject(new Error('unknown_module'));
    if (entry.promise) {
      if (!force) return entry.promise;
      // A refresh after a confirmed write cannot reuse a read begun before it.
      const reload=()=>{entry.queued=null;return ensureModule(name,true)};
      return entry.queued ||= entry.promise.then(reload,reload);
    }
    if (!force && !entry.error && !isStale(entry)) return Promise.resolve();
    if (!entry.loadedAt) entry.status='loading';
    entry.error=null;
    entry.promise=Promise.resolve().then(()=>moduleLoader(name)()).then(()=>{
      entry.loadedAt=Date.now();
      entry.status='loaded';
    },error=>{
      entry.status=entry.loadedAt?'loaded':'error';
      entry.error=error;
      if (cloudReady && ['invalid_session','session_required','not_approved','not_registered'].includes(error?.message)) resetAccess();
      throw error;
    }).finally(()=>{
      entry.promise=null;
      if (cloudReady && (name==='core' || routeModules().includes(name))) scheduleDataRender(name);
    });
    return entry.promise;
  }

  const changedModules=new Set();
  function scheduleDataRender(name) {
    changedModules.add(name);
    if (renderFrame) return;
    renderFrame=requestAnimationFrame(()=>{
      renderFrame=0;
      // A later navigation has already drawn the data it needs.
      const relevant=['core',...routeModules()].some(n=>changedModules.has(n));
      changedModules.clear();
      if (!cloudReady || !relevant) return;
      if (filtersTouched || document.activeElement?.matches('#app input,#app select,#app textarea') || document.querySelector('dialog[open]')) {
        viewBehind=true;
        syncDataStatus();
      } else render();
    });
  }

  function requestRouteData(names) {
    return Promise.allSettled(names.map(name=>ensureModule(name)));
  }

  function revalidateVisible() {
    if (!cloudReady || document.visibilityState!=='visible' || document.querySelector('dialog[open]')) return;
    const names=['core',...routeModules()].filter(name=>isStale(moduleState[name]));
    if (!names.length) return;
    requestRouteData(names);
    syncDataStatus();
  }

  function sectionLoadGate(root, names, heading='') {
    const missing=names.filter(name=>moduleState[name].status!=='loaded');
    if (!missing.length) return false;
    const failed=missing.filter(name=>moduleState[name].error);
    root.innerHTML=heading+'<div class="card empty" role="status">'+(failed.length?'Не удалось загрузить: '+failed.map(n=>moduleLabels[n]).join(', ')+'.':'Загружаем данные…')+'</div>';
    return true;
  }

  function syncDataStatus() {
    const names=['core',...routeModules()], failed=names.filter(name=>moduleState[name].error);
    const updating=names.some(name=>moduleState[name].promise && moduleState[name].loadedAt);
    let notice=document.getElementById('routeDataStatus');
    if (!failed.length && !updating && !viewBehind) { notice?.remove(); return; }
    if (!notice) { notice=document.createElement('div'); notice.id='routeDataStatus'; notice.className='card'; notice.setAttribute('role','status'); $('#app').prepend(notice); }
    const cachedFailure=failed.some(n=>moduleState[n].loadedAt);
    const text=failed.length?'Не обновились: '+failed.map(n=>moduleLabels[n]).join(', ')+'. '+(cachedFailure?'Показаны последние полученные данные.':'Часть данных недоступна.'):viewBehind?'Данные обновились. Примените их, когда закончите работу с фильтрами.':'Обновляем данные…';
    notice.textContent=text+' ';
    if (failed.length || viewBehind) {
      const retry=document.createElement('button');retry.className='btn secondary';retry.textContent=failed.length?'Повторить':'Показать обновления';
      retry.onclick=()=>{ filtersTouched=false; viewBehind=false; if(failed.length)requestRouteData(failed); render(); };
      notice.append(retry);
    }
  }

  function patchMapped(listName, raw, mapper) {
    const mapped = mapper(raw);
    const list = state[listName] || (state[listName] = []);
    const index = list.findIndex(item => item.id === mapped.id);
    if (index < 0) list.push(mapped); else list[index] = mapped;
    return mapped;
  }

  function removeFromState(listName, id) {
    state[listName] = (state[listName] || []).filter(item => item.id !== id);
  }
