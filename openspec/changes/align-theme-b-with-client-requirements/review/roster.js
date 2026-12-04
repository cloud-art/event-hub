// Условия доступа и данные этой вкладки; никаких обращений к ролям старого демо.
const el=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const role=params.get('role');
const allowed=()=>['staff','admin','combined'].includes(role) && el('access').value==='ok';
const assigned=reviewRows.filter(r=>role==='admin' || r[7].startsWith('print-studio'));
const dayMonth=stamp=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit'}).format(stamp);
Object.assign(labels,{
  'К участникам':'Skip to participants','Мероприятие':'Event','Поиск участников':'Search participants',
  'Включить отменённые':'Include cancelled','Подготовить CSV':'Prepare CSV','Скачать CSV':'Download CSV',
  'Участники выбранного мероприятия':'Participants in the selected event','Статус':'Status','Дата записи':'Registration date',
  'Показать ещё':'Show more','Проверка прав':'Access check','Доступ разрешён':'Access granted','Нет доступа':'Access denied',
  'Запись отменена':'Registration cancelled','Место забронировано':'Place reserved','Проверяем оплату':'Checking payment',
  'Файл готов.':'File ready.','Готовим файл…':'Preparing file…','Никого не найдено.':'No matches.','Участников нет.':'No participants.',
  'Вы':'You'
});
function localRow([name,email,status,date]){
  return [english?name.replace(/^Участник (\d+)$/,'Participant $1'):name,email,tr(status),date];
}
function entries(){
  const id=el('meeting').value;
  const event=[...(assigned.find(r=>r[7]===id) || assigned[0])], list=[];
  if(id==='large'){event[1]='Москва';event[5]='Онлайн';}
  if(['sample','large'].includes(id)){
    const count=id==='large'?15000:136;
    for(let i=1;i<=count;i++) list.push([`${tr('Участник')} ${i}`,`person${i}@example.test`,i%20?'Запись подтверждена':'Запись отменена','15.03']);
  }else for(const group of JSON.parse(sessionStorage.getItem('review-groups') || '[]')){
    if(group.session!==id)continue;
    const state=sessionStorage.getItem(`review-state-${group.id}`);
    for(const m of JSON.parse(sessionStorage.getItem(`review-group-${group.id}`) || '[]')){
      const status=m.cancelled?'Запись отменена':state==='confirmed'?'Запись подтверждена':state==='held'?'Место забронировано':'Проверяем оплату';
      list.push([tr(m.name),m.email,status,group.created?dayMonth(group.created):'']);
    }
  }
  return {event,list};
}
function start(){
  setLanguageLinks();
  el('home').href=`journey.html?lang=${english?'en':'ru'}`;
  el('back').href=el('home').href+'&view='+(['admin','combined','staff'].includes(role)?role:'catalog');
  for(const row of assigned)el('meeting').add(new Option(tr(row[4]),row[7]));
  el('meeting').add(new Option(english?'Sample: 136 registrations':'Пример: 136 записей','sample'));
  el('meeting').add(new Option(english?'Online sample: 15,000 registrations':'Пример онлайн: 15 000 записей','large'));
  el('meeting').value=assigned.some(r=>r[7]===params.get('session'))?params.get('session'):'sample';
  el('query').placeholder=english?'Name or email':'Имя или email';
  el('access').value=params.get('access') || 'ok';
  el('access').onchange=()=>{
    const u=new URL(location.href);u.searchParams.set('access',el('access').value);
    history.replaceState(null,'',u);setLanguageLinks();render();
  };
  const localize=()=>{
    if(!english || !allowed())return;
    translateMarkup(el('roster'));
    if(shown.length)el('result').textContent=`Showing ${Math.min(limit,shown.length)} of ${shown.length}`+(el('cancelled').checked?`, cancelled: ${shown.filter(r=>r[2]==='Запись отменена').length}`:'');
    el('occupied').textContent=el('occupied').textContent.replace('Занято мест:','Occupied places:');
    const event=assigned.find(r=>r[7]===el('meeting').value) || assigned[0];el('when').textContent=when(event);el('where').textContent=el('meeting').value==='large'?'Online':tr(event[5]);
  };
  document.title=tr('Список участников')+' | EventHub';translateMarkup(document.body);
  for(const id of ['query','cancelled','meeting','more','access'])el(id).addEventListener(id==='query'?'input':id==='more'?'click':'change',localize);
  new MutationObserver(()=>{if(english){translateMarkup(el('feedback'));translateMarkup(el('export'));}}).observe(el('roster'),{subtree:true,childList:true});
  render();localize();
  window.addEventListener('pageshow',()=>{render();localize();});
}
