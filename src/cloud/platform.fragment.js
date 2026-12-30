/* @fragment 0278 */
  function resetAccess() {
    cloudReady=false;
    document.body.dataset.locked='loading';
    for(const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    $('#app').textContent='Проверяем доступ…';
    location.reload();
  }

  async function loadCoreCloud() {
    const data=await api('load');
    // Do not replace a known-good snapshot with malformed/partial data.
    if (!data.current_user?.id || !Array.isArray(data.projects) || !Array.isArray(data.expenses) || !Array.isArray(data.stages)) throw new Error('incomplete_load');
    const projects=data.projects.map(mapProject), expenses=data.expenses.map(mapExpense), stages=data.stages.map(mapStage);
    // A fresh page discards every previously authorized in-memory module.
    if (currentUser && (currentUser.id!==data.current_user.id || currentUser.role!==data.current_user.role ||
      (currentUser.role==='foreman' && state.projects.some(p=>!projects.some(next=>next.id===p.id))))) {
      resetAccess();
      return;
    }
    currentUser=data.current_user;
    Object.assign(state,{projects,expenses,stages});
  }

/* @fragment 1414 */
  function renderFutureModuleCloud(tab) {
    const modules = {
      leads: ['◇', 'Заявки', 'Базовый экран и маршрут готовы. Воронка и превращение заявки в объект будут реализованы на отдельном этапе.', 'Дизайнер → Заявка → Объект'],
      designers: ['✦', 'Дизайнеры', 'Базовый экран CRM готов. Контакты, воронка и история взаимодействий появятся на отдельном этапе.', 'Дизайнер → Заявки / Объекты'],
      masters: ['◎', 'Мастера', 'Базовый экран общей базы готов. Специализации, занятость и назначения появятся на отдельном этапе.', 'Мастер → Объект / Этап'],
    };
    const [icon, title, description, relation] = modules[tab];
    $('#app').innerHTML = `${pageHeader(`ADMA · ${title.toUpperCase()}`, title, 'Раздел встроен в единую структуру приложения')}${moduleScreen(icon, title, description, relation)}`;
  }


/* @fragment 1488 */
  function renderFallbackCloud() {
    const adminPage=['finance','masters','designers','leads','knowledge'].includes(state.tab);
    const heading=()=>pageHeader('ADMA',globalTabLabels[state.tab]||'Раздел','');
    if(adminPage && !canManageProjects()) {
      $('#app').innerHTML=heading()+moduleScreen('◇','Доступ ограничен','Этот раздел доступен владельцу и партнёру. Назначенные вам объекты доступны в разделе «Объекты».');
      return;
    }
    if(adminPage && sectionLoadGate($('#app'),routeModules(),heading())) return;
    if (state.tab === 'finance') return renderGlobalFinanceCloud();
    if (state.tab === 'masters') return renderMastersCloud();
    if (state.tab === 'designers') return renderDesignersCloud();
    if (state.tab === 'leads') return renderLeadsCloudHotfix();
    if (state.tab === 'knowledge') return renderKnowledgeCloudHotfix();
    return renderMoreCloud();
  }

  function renderMoreCloud() {
    const role = currentUser?.role || 'foreman';
    const name = [currentUser?.first_name, currentUser?.last_name].filter(Boolean).join(' ');
    $('#app').innerHTML = `${pageHeader('ADMA · ПРОФИЛЬ', 'Ещё', 'Разделы приложения и настройки доступа')}<div class="mobile-module-links"><button class="card mobile-module-link" data-mobile-route="leads"><span>◇</span><strong>Заявки</strong><small>Воронка обращений</small></button><button class="card mobile-module-link" data-mobile-route="designers"><span>✦</span><strong>Дизайнеры</strong><small>Партнёрская CRM</small></button><button class="card mobile-module-link" data-mobile-route="masters"><span>◎</span><strong>Мастера</strong><small>Команда и занятость</small></button><button class="card mobile-module-link" data-mobile-route="knowledge"><span>▤</span><strong>База знаний</strong><small>Техкарты и косяки</small></button></div><div class="card"><strong>Облачная синхронизация включена</strong><p class="muted">Объекты, расходы и чеки хранятся в защищённом облаке Supabase и доступны на ваших устройствах.</p></div>
      <div class="card"><small class="muted">Ваш доступ</small><strong style="display:block;margin-top:6px">${roleLabel(role)}</strong>${name ? `<div class="muted" style="margin-top:4px">${esc(name)}</div>` : ''}</div>
      ${role === 'owner' ? '<div class="card"><strong>Команда</strong><p class="muted">Новые сотрудники сначала открывают Mini App через @Admafinance_bot. После этого они появятся здесь и будут ждать подтверждения.</p><button id="teamAccess" class="btn primary" style="width:100%">Команда и доступ</button></div>' : ''}
      <div class="card"><strong>Вход в браузере</strong><p class="muted">${currentUser?.web_login ? 'Ваш логин: ' + esc(currentUser.web_login) : 'Настройте логин и пароль для входа без Telegram.'}</p><button id="webCredentials" class="btn secondary">${currentUser?.web_login ? 'Изменить пароль' : 'Настроить вход'}</button>${!initData ? '<button id="webLogout" class="btn danger" style="margin-left:8px">Выйти</button>' : ''}</div>
      <div class="card"><strong>ADMA Dashboard</strong><p class="muted">Единое рабочее пространство · frontend-основа v22</p></div>`;
    document.querySelectorAll('[data-mobile-route]').forEach(button => button.onclick = () => navigateGlobal(button.dataset.mobileRoute));
    const teamBtn = document.getElementById('teamAccess');
    if (teamBtn) teamBtn.onclick = openTeamAccess;
    document.getElementById('webCredentials').onclick = () => openWebCredentials(currentUser);
    const logout = document.getElementById('webLogout');
    if (logout) logout.onclick = async () => { logout.disabled = true; try { await AdmaAuth.logout(); } finally { location.reload(); } };
  }

  function installCloudHandlers() {
    renderMore = renderFallbackCloud;
    renderHome = renderHomeCloud;
    renderProjects = renderProjectsCloud;
    renderProject = renderProjectCloud;
    renderDue = renderDueCloud;
    const baseRender = render;
    render = function() {
      if(!cloudReady) return;
      const route=routeHash(), names=routeModules();
      if(renderedRoute!==route) {
        renderedRoute=route; filtersTouched=false;
        requestRouteData(names);
      }
      viewBehind=false;
      baseRender(); syncAppChrome(); syncRouteHash(); syncDataStatus();
    };
    document.addEventListener('input',e=>{if(e.target.closest('#app'))filtersTouched=true},true);
    document.addEventListener('change',e=>{if(e.target.closest('#app'))filtersTouched=true},true);
    window.addEventListener('focus',revalidateVisible);
    window.addEventListener('online',revalidateVisible);
    document.addEventListener('visibilitychange',revalidateVisible);
    bindPayerControl();
    window.addEventListener('hashchange', () => { applyHashRoute(); render(); });
    installProjectHandlers();
    installFinanceHandlers();
  }

  function authErrorMessage(e) {
    const messages = {
      invalid_credentials: 'Неверный логин или пароль',
      invalid_session: 'Войдите снова — сессия завершилась',
      session_required: 'Введите логин и пароль',
      not_approved: 'Доступ отключён. Обратитесь к владельцу.',
      not_registered: 'Для этого аккаунта ещё не настроен доступ',
      invalid_login: 'Логин: 3–40 символов, латинские буквы, цифры, точка, дефис или подчёркивание',
      weak_password: 'Пароль должен содержать от 10 до 128 символов',
      login_taken: 'Этот логин уже занят',
      current_password_invalid: 'Текущий пароль неверен',
      account_create_failed: 'Не удалось настроить аккаунт. Повторите через «Команда и доступ».',
      account_link_failed: 'Пароль обновлён, но логин не сохранён. Проверьте логин в команде.',
      forbidden: 'Недостаточно прав',
      auth_unavailable: 'Сервис входа временно недоступен. Попробуйте ещё раз.',
    };
    return messages[e.message] || 'Не удалось выполнить запрос. Попробуйте ещё раз.';
  }

  function renderLogin(message = '') {
    document.body.dataset.locked = 'login';
    cloudReady = false;
    state.projects = []; state.expenses = [];
    $('#app').innerHTML = `<section class="card login-card"><h2>Вход в ADMA Finance</h2><p class="muted">Объекты, расходы и чеки — в одном месте.</p><form id="loginForm"><label>Логин<input id="webLogin" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="40"></label><label>Пароль<input id="webPassword" type="password" autocomplete="current-password" required maxlength="128"></label><p id="loginError" role="alert">${esc(message)}</p><button class="btn primary" style="width:100%">Войти</button></form><p class="muted">Первый вход? Настройте логин и пароль в Telegram: «Ещё → Вход в браузере». Сотрудникам доступ выдаёт владелец.</p></section>`;
    document.getElementById('loginForm').onsubmit = async ev => {
      ev.preventDefault();
      const form = ev.currentTarget, btn = form.querySelector('button');
      if (btn.disabled) return;
      btn.disabled = true;
      document.getElementById('loginError').textContent = '';
      try {
        await AdmaAuth.login(document.getElementById('webLogin').value.trim(), document.getElementById('webPassword').value);
        document.getElementById('webPassword').value = '';
        await start();
      } catch(e) { document.getElementById('loginError').textContent = authErrorMessage(e); }
      finally { btn.disabled = false; }
    };
  }

  function openWebCredentials(user) {
    let dlg = document.getElementById('accountDlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'accountDlg'; document.body.appendChild(dlg); }
    const isSelf = user?.id === currentUser.id;
    dlg.innerHTML = `<form id="accountForm"><div class="sheethead"><button type="button" id="closeAccount">Отмена</button><h2>${user ? 'Логин и пароль' : 'Новый сотрудник'}</h2><button class="btn primary">Сохранить</button></div>${!user ? '<label>Имя<input id="accountName" required maxlength="100"></label><label>Роль<select id="accountRole"><option value="foreman">Прораб</option><option value="partner">Партнёр</option></select></label>' : ''}<label>Логин<input id="accountLogin" value="${esc(user?.web_login||'')}" required pattern="[A-Za-z0-9._-]{3,40}" maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false"></label>${isSelf && !initData ? '<label>Текущий пароль<input id="accountCurrentPassword" type="password" autocomplete="current-password" required></label>' : ''}<label>Новый пароль<input id="accountPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="128"></label><label>Повторите пароль<input id="accountPasswordRepeat" type="password" autocomplete="new-password" required minlength="10" maxlength="128"></label><p class="muted">Пароль от 10 символов. Логин — латинские буквы и цифры, точка, дефис или подчёркивание.</p><p id="accountMessage" role="alert"></p></form>`;
    dlg.querySelector('#closeAccount').onclick = () => dlg.close();
    dlg.querySelector('#accountForm').onsubmit = async ev => {
      ev.preventDefault();
      const form = ev.currentTarget, controls = [...form.querySelectorAll('input,select,button')];
      if (controls.some(el => el.disabled)) return;
      const password = dlg.querySelector('#accountPassword').value;
      const msg = dlg.querySelector('#accountMessage');
      if (password !== dlg.querySelector('#accountPasswordRepeat').value) { msg.textContent = 'Пароли не совпадают'; return; }
      const payload = {action:user ? 'set_credentials' : 'create_user',user_id:user?.id,login:dlg.querySelector('#accountLogin').value.trim(),password,currentPassword:dlg.querySelector('#accountCurrentPassword')?.value,name:dlg.querySelector('#accountName')?.value,role:dlg.querySelector('#accountRole')?.value};
      controls.forEach(el => el.disabled = true);
      try {
        const data = await post('account-admin', { ...await AdmaAuth.credentials(), ...payload });
        form.reset(); dlg.close();
        if (isSelf) { currentUser.web_login = data.login; render(); }
        else await openTeamAccess();
        banner('Вход настроен. Логин: ' + data.login, 'ok');
      } catch(e) { msg.textContent = authErrorMessage(e); }
      finally { controls.forEach(el => el.disabled = false); }
    };
    dlg.showModal();
  }

  async function start() {
    if (!initData && !AdmaAuth.hasSession()) { renderLogin(); return; }
    banner('Подключаю облако…');
    try {
      if (initData) {
        const auth = await post('telegram-auth', { initData });
        if (!auth.user?.is_active) throw new Error('not_approved');
      }
      await ensureModule('core',true);
      state.project = null;
      // The authenticated cloud response is canonical; optional old cache cleanup
      // must never turn a successful load/write into a reported server failure.
      AdmaAuth.clearFinancialCache();
      cloudReady = true;
      installCloudHandlers();
      delete document.body.dataset.locked;
      applyHashRoute();
      document.getElementById('cloudBanner')?.remove();
      render();
    } catch (e) {
      if (!initData) {
        if (['invalid_session','session_required','not_approved','not_registered'].includes(e.message)) AdmaAuth.forget();
        renderLogin(authErrorMessage(e));
      } else {
        document.body.dataset.locked = 'login';
        $('#app').innerHTML = '<div class="card">Не удалось подключиться. Закройте Mini App и откройте снова.</div>';
        banner(authErrorMessage(e), 'error');
      }
    }
  }

  setTimeout(start, 0);
