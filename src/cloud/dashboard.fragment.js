/* @fragment 0722 */
  let dashboardPeriod = businessDate().slice(0,7);
  let dashboardLoadErrors = [];

  function renderHomeCloud() {
    if (!canManageProjects()) {
      $('#app').innerHTML=`${pageHeader('ADMA · ОБЗОР','Главная','Операционный Dashboard доступен владельцу и партнёру')}${moduleScreen('⌂','Доступ ограничен','Финансовые и CRM-агрегаты Главной доступны административным ролям.','Объекты остаются доступны через основное меню')}`;
      return;
    }
    const today = businessDate();
    const monthLabel = reportMonthLabel(dashboardPeriod);
    const projects = activeProjects();
    const finance = moduleState.finance.status==='loaded'?companyFinanceTotals(dashboardPeriod):null;
    const overdueDays = value => Math.max(1,daysBetween(String(value||'').length>10?businessDate(new Date(value)):String(value||'').slice(0,10),today));
    const taskOwner = task => taskAssigneeLabel(task)==='Не назначен'?'':taskAssigneeLabel(task);
    const attentions=[];
    projects.forEach(project=>{
      const summary=scheduleSummary(project.id);
      summary.delayed.forEach(stage=>attentions.push({priority:2,days:stage.plannedEnd?overdueDays(stage.plannedEnd):1,icon:'!',title:`Этап «${stage.name}» задерживается`,detail:`${project.name} · ${delayLabel(summary)}`,projectId:project.id,section:'schedule'}));
      if(project.plannedEndDate&&project.plannedEndDate<today&&!['handover','warranty'].includes(project.status))attentions.push({priority:2,days:overdueDays(project.plannedEndDate),icon:'!',title:'Просрочена плановая сдача',detail:`${project.name} · ${overdueDays(project.plannedEndDate)} дн.`,projectId:project.id,section:'overview'});
    });
    if(moduleState.operations.status==='loaded')(state.projectTasks||[]).forEach(task=>{
      const bucket=taskBucket(task,today),project=proj(task.projectId);if(bucket==='overdue')attentions.push({priority:2,days:overdueDays(task.deadline),icon:'✓',title:`Просрочена задача · ${task.title}`,detail:`${project?.name||'Объект'} · ${overdueDays(task.deadline)} дн.${taskOwner(task)?' · '+taskOwner(task):''}`,projectId:task.projectId,section:'tasks'});else if(bucket==='today'&&task.priority==='urgent')attentions.push({priority:1,days:0,icon:'✓',title:`Срочная задача сегодня · ${task.title}`,detail:project?.name||'Объект',projectId:task.projectId,section:'tasks'});
    });
    if(moduleState.leads.status==='loaded')(state.leads||[]).filter(leadOverdue).forEach(lead=>attentions.push({priority:2,days:overdueDays(lead.nextContactAt),icon:'◇',title:`Заявка · ${lead.clientName}`,detail:`${lead.nextAction||'Следующий контакт'} · ${overdueDays(lead.nextContactAt)} дн.`,leadId:lead.id}));
    if(moduleState.designers.status==='loaded')(state.designers||[]).filter(designerOverdue).forEach(designer=>attentions.push({priority:2,days:overdueDays(designer.nextContactAt),icon:'✦',title:`Связаться с дизайнером · ${designerName(designer)}`,detail:`${designer.nextAction||'Следующий контакт'} · ${overdueDays(designer.nextContactAt)} дн.`,designerId:designer.id}));
    if(moduleState.finance.status==='loaded')(state.acts||[]).filter(x=>['issued','signed','partially_paid'].includes(x.status)&&actPaid(x.id)<numeric(x.amount)).forEach(x=>attentions.push({priority:1,days:0,icon:'₽',title:`Акт №${x.number} ожидает оплаты`,detail:`${proj(x.projectId)?.name||'Объект'} · ${money(numeric(x.amount)-actPaid(x.id))}`,projectId:x.projectId,section:'finance',financeSection:'acts'}));
    if(moduleState.finance.status==='loaded')(state.waybills||[]).filter(x=>['sent','partially_paid'].includes(x.status)&&waybillPaid(x.id)<numeric(x.amount)).forEach(x=>attentions.push({priority:1,days:0,icon:'₽',title:`Накладная №${x.number} не закрыта`,detail:`${proj(x.projectId)?.name||'Объект'} · ${money(numeric(x.amount)-waybillPaid(x.id))}`,projectId:x.projectId,section:'finance',financeSection:'waybills'}));
    const attention=attentions.sort((a,b)=>b.priority-a.priority||b.days-a.days).slice(0,10);
    const attentionRows=attention.map(item=>`<button class="attention-item ${item.priority===2?'critical':'warning'}" ${item.projectId?`data-open-project="${esc(item.projectId)}" data-section="${esc(item.section)}" data-finance-section="${esc(item.financeSection||'')}"`:item.leadId?`data-home-lead="${esc(item.leadId)}"`:`data-home-designer="${esc(item.designerId)}"`}><span aria-hidden="true" class="attention-icon">${item.icon}</span><span class="grow"><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></span><b>${item.priority===2?'Критично':'Важно'}</b></button>`);
    const attentionHtml=attentionRows.slice(0,3).join('')+(attentionRows.length>3?`<details class="dashboard-more"><summary>Ещё ${attentionRows.length-3}</summary>${attentionRows.slice(3).join('')}</details>`:'');
    const activeLeads=(state.leads||[]).filter(x=>!leadTerminal(x)),newLeads=activeLeads.filter(x=>x.status==='new'),contracts=(state.leads||[]).filter(x=>x.status==='contract'),overdueLeads=activeLeads.filter(leadOverdue);
    const leadRank={new:1,negotiation:2,estimate:3,measurement:4,contacted:5,contract:6,lost:7};
    const leadPreview=[...(state.leads||[])].sort((a,b)=>(leadOverdue(b)?1:0)-(leadOverdue(a)?1:0)||(leadRank[a.status]||9)-(leadRank[b.status]||9)||String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,5);
    const activeDesigners=(state.designers||[]).filter(x=>!x.isArchived&&!designerTerminalStatuses.has(x.status)),designerOverdues=activeDesigners.filter(designerOverdue),referredDesigners=activeDesigners.filter(x=>['referred_lead','has_project'].includes(x.status)),projectDesigners=activeDesigners.filter(x=>x.status==='has_project'||designerProjects(x.id).length),designerContacts=activeDesigners.filter(x=>x.nextContactAt).sort((a,b)=>(designerOverdue(b)?1:0)-(designerOverdue(a)?1:0)||a.nextContactAt.localeCompare(b.nextContactAt)).slice(0,5);
    const tasks=(state.projectTasks||[]).filter(x=>!['completed','cancelled'].includes(x.status)),taskCounts={overdue:0,today:0,upcoming:0};tasks.forEach(x=>{const bucket=taskBucket(x,today);if(taskCounts[bucket]!=null)taskCounts[bucket]++});const taskPreview=[...tasks].sort((a,b)=>(taskBucket(a,today)==='overdue'?0:taskBucket(a,today)==='today'?1:2)-(taskBucket(b,today)==='overdue'?0:taskBucket(b,today)==='today'?1:2)||String(a.deadline||'9999').localeCompare(String(b.deadline||'9999'))).slice(0,5);
    const portfolioRows=projects.slice(0,8).map(project=>{const summary=scheduleSummary(project.id),responsible=(state.projectResponsibles||[]).find(x=>x.project_id===project.id&&x.user?.is_active!==false)?.user,current=summary.current||summary.next;return `<button class="dashboard-project" data-open-project="${esc(project.id)}"><span class="status-dot ${summary.delay?'critical':summary.stages.length?'':'warn'}"></span><span class="grow"><strong>${esc(project.name)}</strong><span>${esc(projectStatusLabel(project.status))} · ${summary.stages.length?summary.progress+'%':'готовность не задана'}${responsible?' · '+esc(responsibleName(responsible)):''}</span><span>${esc(current?.name||'Текущий этап не определён')} · сдача ${esc(projectDate(project.plannedEndDate))}</span></span><b>${esc(summary.delay?`−${summary.delay} дн.`:summary.stages.length?'По графику':'Нет данных')}</b></button>`});
    const projectRows=portfolioRows.slice(0,3).join('')+(portfolioRows.length>3?`<details class="dashboard-more"><summary>Ещё ${portfolioRows.length-3}</summary>${portfolioRows.slice(3).join('')}</details>`:'');
    const leadRows=leadPreview.map(x=>`<button class="dashboard-preview" data-home-lead="${esc(x.id)}"><span class="lead-avatar">◇</span><span class="grow"><strong>${esc(x.clientName)} · ${esc(x.projectName)}</strong><small>${esc(leadStatusLabels[x.status]||x.status)} · ${esc(leadSourceLabels[x.source]||x.source)}${x.designerId?' · '+esc(designerName(leadDesigner(x))):''}</small><small class="${leadOverdue(x)?'danger-text':''}">${esc(x.nextContactAt?designerContactDate(x.nextContactAt):'Следующий контакт не назначен')}</small></span></button>`).join('');
    const designerRows=`<div class="dashboard-mini-stats"><span><b>${referredDesigners.length}</b><small>передали заявки</small></span><span><b>${projectDesigners.length}</b><small>с объектами</small></span></div>`+(designerContacts.map(x=>`<button class="dashboard-preview" data-home-designer="${esc(x.id)}"><span class="master-avatar">${esc(designerName(x).slice(0,2).toUpperCase())}</span><span class="grow"><strong>${esc(designerName(x))}</strong><small>${esc(x.studio||designerStatusLabels[x.status]||'Дизайнер')}</small><small class="${designerOverdue(x)?'danger-text':''}">${esc(designerContactDate(x.nextContactAt))} · ${esc(x.nextAction||'Связаться')}</small></span></button>`).join('')||'<div class="empty compact-empty">Ближайших контактов пока нет</div>');
    const taskRows=taskPreview.map(x=>`<button class="dashboard-preview" data-open-project="${esc(x.projectId)}" data-section="tasks"><span class="priority-dot ${esc(x.priority)}"></span><span class="grow"><strong>${esc(x.title)}</strong><small>${esc(proj(x.projectId)?.name||'Объект')}${taskOwner(x)?' · '+esc(taskOwner(x)):''}</small><small class="${taskBucket(x,today)==='overdue'?'danger-text':''}">${esc(x.deadline?projectDate(x.deadline):'Без срока')} · ${esc(taskPriorityLabels[x.priority]||'Обычный')}</small></span></button>`).join('');
    const metric=(label,value,note,route,style='')=>`<button type="button" class="card dashboard-metric ${style}" data-home-tab="${route}">${style==='report-result'?'<svg class="nav-icon report-result-icon" aria-hidden="true" focusable="false"><use href="assets/icons/navigation.svg#chart-no-axes-column-increasing"></use></svg>':''}<small>${label}</small><strong>${value}</strong><span>${note}</span></button>`;
    const stateText=name=>moduleState[name].status==='error'?'Не удалось загрузить':'Данные загружаются';
    const empty=text=>`<div class="empty compact-empty">${text}</div>`;
    const reportValue=value=>finance?money(value):'—';
    const amountNote=finance?esc(monthLabel):stateText('finance');
    const incomplete=['finance','operations','leads','designers'].filter(name=>moduleState[name].status!=='loaded');
    const names={finance:'финансы',operations:'задачи',leads:'заявки',designers:'дизайнеры'};
    const modulePanel=(name,title,subtitle,rows,fallback,tab)=>`<section class="card panel-card"><div class="section compact"><div><h2>${title}</h2><p>${moduleState[name].status==='loaded'?subtitle:stateText(name)}</p></div>${tab?`<button class="btn secondary" data-home-tab="${tab}" aria-label="Открыть раздел: ${title}">Все →</button>`:''}</div><div class="dashboard-preview-list">${moduleState[name].status==='loaded'?(rows||empty(fallback)):empty('Сводка пока недоступна')}</div></section>`;
    const projectFinances=projects.slice(0,6).map(project=>{const totals=finance?projectFinanceTotals(project.id,dashboardPeriod):null;return `<button class="dashboard-finance-project" data-open-project="${esc(project.id)}" data-section="finance"><span><strong>${esc(project.name)}</strong><small>Прибыль за месяц</small></span><b>${reportValue(totals?.profit)}</b><span>К возмещению сейчас: ${money(outstanding(project.id))}</span></button>`}).join('');
    $('#app').innerHTML = `${pageHeader('ADMA · ОБЗОР','Главная','Рабочая сводка на '+esc(new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Moscow'}).format(new Date())),  '<div class="report-actions"><button data-add-check class="btn secondary">+ Чек</button><button id="homeAddProject" class="btn primary">+ Объект</button></div>' )}
      <div class="work-overview">
        <section class="dashboard-columns dashboard-primary" aria-label="Оперативная сводка">
          <section class="card panel-card dashboard-attention">
            <div class="section compact"><div><div class="report-eyebrow">На сегодня</div><h2>Требует внимания</h2></div><span class="attention-count" aria-label="Найдено: ${attentions.length}">${attentions.length}</span></div>
            ${incomplete.length?`<p class="report-status" role="status">Сводка неполная: ${incomplete.map(n=>names[n]).join(', ')}.</p>`:''}
            <div class="attention-list">${attentionHtml||empty(incomplete.length?'В загруженных разделах замечаний нет':'Нет элементов, требующих внимания')}</div>
            ${attentions.length>10?'<small class="report-footnote">Показаны 10 самых приоритетных</small>':''}
          </section>
          <section class="card panel-card portfolio-panel"><div class="section compact"><div><div class="report-eyebrow">Портфель</div><h2>Активные объекты</h2></div><button class="btn secondary" data-home-tab="projects" aria-label="Открыть все объекты">Все →</button></div><div class="activity-list">${projectRows||empty('Активных объектов пока нет')}</div></section>
        </section>
        <section class="dashboard-kpis report-section" aria-labelledby="reportMonthTitle">
          <div class="report-section-head"><div><div class="report-eyebrow">Управленческий учёт</div><h2 id="reportMonthTitle">Результат за месяц</h2></div><label class="report-period">Отчётный месяц<input id="dashboardPeriod" type="month" value="${esc(dashboardPeriod)}"></label></div>
          <div class="report-metrics">
            ${metric('Итоговая прибыль ADMA',reportValue(finance?.profit),finance?'Прибыль объектов − общие расходы':amountNote,'finance','report-result')}
            ${metric('Прибыль объектов',reportValue(finance?.objectProfit),amountNote,'finance')}
            ${metric('Общие расходы',reportValue(finance?.general),amountNote,'finance')}
          </div>
          <p class="cash-receipts"><span>Поступило по актам <small>По датам оплат заказчиков · отдельно от прибыли</small></span><strong>${finance?receiptMoney(receivedOnActsKopecks(dashboardPeriod)):'—'}</strong></p>
          <div class="report-current"><div><div class="report-eyebrow">На текущую дату</div><p>Не зависит от выбранного месяца</p></div>
            ${metric('К возмещению',money(outstanding()),'Незакрытые чеки за всё время','finance','balance-metric')}
            ${metric('Активные объекты',projects.length,`${projects.filter(p=>scheduleSummary(p.id).current).length} с текущим этапом`,'projects','balance-metric')}
          </div>
        </section>
        <section class="dashboard-secondary" aria-label="Контакты и задачи">
          ${modulePanel('leads','Заявки',`${newLeads.length} новых · ${activeLeads.length} активных · ${contracts.length} договоров · ${overdueLeads.length} просрочено`,leadRows,'Заявок пока нет','leads')}
          ${modulePanel('operations','Задачи',`${taskCounts.overdue} просрочено · ${taskCounts.today} сегодня · ${taskCounts.upcoming} предстоит`,taskRows,'Активных задач пока нет')}
          ${modulePanel('designers','Дизайнеры',`${activeDesigners.length} активных · ${designerOverdues.length} контактов просрочено`,designerRows,'Ближайших контактов пока нет','designers')}
        </section>
        <section class="card panel-card dashboard-finance"><div class="section compact"><div><h2>Финансы по объектам</h2><p>${esc(monthLabel)} · Чеки / Разное не вычитаются из прибыли</p></div><button class="btn secondary" data-home-tab="finance">Финансы →</button></div><div class="dashboard-finance-grid">${projectFinances||empty('Нет активных объектов для сводки')}</div></section>
      </div>`;
    const check=document.querySelector('[data-add-check]');if(check)check.onclick=()=>openExpense();
    const add = document.getElementById('homeAddProject'); if (add) add.onclick = openProjectCreateCloud;
    document.getElementById('dashboardPeriod').onchange=event=>{dashboardPeriod=event.target.value||businessDate().slice(0,7);renderHomeCloud()};
    document.querySelectorAll('[data-home-tab]').forEach(button => button.onclick = () => { if(button.dataset.homeTab==='finance'){globalFinanceSection='summary';globalFinancePeriod=dashboardPeriod}navigateGlobal(button.dataset.homeTab) });
    document.querySelectorAll('[data-open-project]').forEach(button => button.onclick = () => navigateProject(button.dataset.openProject, button.dataset.section || 'overview', button.dataset.financeSection || null));
    document.querySelectorAll('[data-home-lead]').forEach(button=>button.onclick=()=>openLeadDetails(button.dataset.homeLead));
    document.querySelectorAll('[data-home-designer]').forEach(button=>button.onclick=()=>openDesignerDetails(button.dataset.homeDesigner));
  }
