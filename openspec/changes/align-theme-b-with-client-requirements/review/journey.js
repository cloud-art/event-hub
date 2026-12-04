// Состояния выбирает проверяющий. Это не модель денег, писем или полномочий.
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
setLanguageLinks();
params.set('lang',english ? 'en' : 'ru');
const views = {
  catalog: ['Расписание встреч'],
  login: ['Войти для записи', 'Нужен подтверждённый адрес заказчика.', ['Создать аккаунт', 'signup'], ['Восстановить доступ', 'recover']],
  signup: ['Создать аккаунт', 'Укажите адрес заказчика. Адреса коллег подтверждать при оформлении не нужно.'],
  recover: ['Восстановить доступ', 'Укажите адрес аккаунта.'],
  email: ['Проверьте почту', 'Продолжение доступно после перехода по ссылке из письма.', ['Вернуться ко входу', 'login']],
  resetMail: ['Восстановление пароля', 'Продолжение доступно по ссылке из письма.', ['Вернуться ко входу', 'login']],
  resetForm: ['Новый пароль', 'Введите новый пароль.'],
  restored: ['Доступ восстановлен', 'Пароль изменён.', ['Войти для записи', 'login']],
  verified: ['Адрес подтверждён', 'Можно продолжить запись на выбранный сеанс.', ['Продолжить запись', 'card']],
  limited: ['Слишком много попыток', 'Повторите вход позже. Место не забронировано.'],
  held: ['Места забронированы', 'Заказчик может оплатить всю группу или отказаться от всей брони.', ['Перейти к оплате', 'gateway'], ['Отказаться от брони', 'withdraw']],
  gateway: ['Переход к оплате', 'В рабочем сервисе откроется страница шлюза. Здесь платёж не создаётся.', ['Вернуться в EventHub', 'waiting']],
  withdraw: ['Отказаться от всей брони?', 'После отказа места освободятся. Новая запись не гарантирована.', ['Оставить бронь', 'held'], ['Отказаться от всей брони', 'withdrawn']],
  withdrawn: ['Бронь отменена', 'Бронь всей группы снята.', ['Вернуться к расписанию', 'catalog']],
  waiting: ['Проверяем оплату', 'Результат пока неизвестен. Повторно платить не нужно.', ['Мои мероприятия', 'pendingAccount']],
  pendingAccount: ['Мои мероприятия', 'Проверяем оплату. Подтверждения участия пока нет.', ['Статус оплаты', 'waiting']],
  refunding: ['Возврат в процессе', 'Полный возврат плательщику тем же способом. Зачисление пока не подтверждено.'],
  refunded: ['Деньги возвращены', 'Возврат подтверждён.'],
  restoredGroup: ['Группа восстановлена', 'Оплата подтверждена, места оформлены для всей группы.', ['Мои мероприятия', 'account']],
  paymentOK: ['Оплата подтверждена', 'Места оформлены для всей группы.', ['Мои мероприятия', 'account']],
  expired: ['Срок брони истёк', 'Сервер подтвердил освобождение мест. При новой записи наличие мест проверяется заново.', ['К мероприятию', 'card']],
  manual: ['Оплата на проверке', 'Требуется ручная сверка. Повторная оплата недоступна.'],
  account: ['Мои мероприятия', 'Актуальные записи', ['Моё участие', 'participant'], ['История', 'history']],
  history: ['История', 'Нет завершённых мероприятий.', ['Актуальные', 'account']],
  participant: ['Моё участие', 'Онлайн. Время мероприятия: 14:00 UTC+3. Ваше время: 16:00 UTC+5.', ['Открыть трансляцию', 'stream'], ['Отменить моё участие', 'cancel']],
  stream: ['Трансляция', 'Пример доступа подтверждённого участника. Внешний адрес в макете не задан.'],
  owner: ['Участники моей группы', 'Вы заказчик и не занимаете место. Ссылка трансляции недоступна.', ['Отменить место коллеги', 'cancelOther'], ['Исправить email','correction'], ['История','history']],
  correction: ['Исправить email','Отмените место по обычным правилам и оформите новую запись. Место не гарантировано.'],
  mailConfirmed:['Письмо о записи','Запись подтверждена. Письмо получает каждый участник.',['Открыть трансляцию','stream']],
  mailMoved:['Изменение мероприятия','Изменённые дату, время или площадку сообщаем участникам и заказчику.'],
  mailCancelled:['Письмо об отмене','Коллега отменил своё оплаченное участие. Об отмене сообщаем ему и заказчику без дублей. Другим коллегам не пишем.'],
  mailRefund:['Оплата возвращена','О результате возврата сообщаем плательщику.'],
  placeRefunded:['Возврат за место подтверждён','Стоимость одного места возвращена плательщику тем же способом. Остальные записи не изменились.',['Мои мероприятия','account']],
  heldMoved:['Перенос неоплаченной брони','Перенос позже не продлевает бронь. При переносе раньше её срок ограничен новым началом.', ['Моя бронь','held']],
  invited: ['Моё приглашение', 'Адрес подтверждён. Доступны только своё участие и его отмена.', ['Открыть трансляцию', 'stream'], ['Отменить моё участие', 'cancel']],
  cancel: ['Отменить моё участие?', 'Остальные места сохранятся. За это место полагается полный возврат плательщику.', ['Оставить место', 'participant'], ['Отменить моё участие', 'cancelled']],
  cancelOther: ['Отменить место коллеги?', 'Остальные места сохранятся. Деньги за это место вернутся плательщику.', ['Оставить место', 'owner'], ['Отменить место', 'cancelled']],
  cancelled: ['Участие отменено', 'Место освобождено. Остальные записи не изменились.', ['Мои мероприятия','account']],
  noRefund: ['Отменить моё участие?', 'До начала менее суток. Деньги не вернутся.', ['Оставить место', 'participant'], ['Отменить моё участие', 'cancelled']],
  tooLate: ['Отмена недоступна', 'До начала осталось меньше 30 минут. Запись сохраняется.'],
  unpublished: ['Мероприятие снято с публикации', 'Детали доступны заказчику действующей брони.', ['Карточка','privateCard'], ['Моя бронь', 'held']],
  mailDelay: ['Запись подтверждена', 'Участие доступно в кабинете независимо от доставки письма.', ['Моё участие', 'participant']],
  moved: ['Мероприятие перенесено', 'Действующая запись сохранена. Срок отмены рассчитывается от нового начала.', ['Моё участие', 'participant']],
  staff: ['Участники моих мероприятий', 'Мастерская на набережной', ['Список участников', 'roster']],
  admin: ['Участники мероприятий', 'Доступ администратора ко всем мероприятиям.', ['Список участников', 'roster'], ['Отмена участия', 'cancelOther']],
  combined: ['Мои мероприятия', 'Доступны личные записи и раздел организатора.', ['Моё участие', 'participant'], ['Мои мероприятия организатора', 'staff']],
  over: ['Вместимость зала превышена', 'Действующие места сохраняются. Новые места в зале не выдаются.', ['Список участников', 'roster']],
  denied: ['Нет доступа', 'Список участников и скачивание файла недоступны.'],
  unavailable: ['Не удалось проверить права', 'Список участников и готовый файл не показаны.'],
  exportPending: ['Готовим CSV', 'В выгрузку войдут все совпадения с выбранными условиями.'],
  exportReady: ['Файл готов', 'Доступ к скачиванию проверяется заново.', ['Пример отзыва перед скачиванием', 'denied']],
  empty: ['Участники не найдены', 'Совпадений с выбранными условиями нет.', ['Вернуться к списку', 'roster']],
  fallback: ['Event details', 'Открытая встреча о ручной печати: от эскиза до первого оттиска.']
};
let view = Object.hasOwn(views, params.get('view')) ? params.get('view') : 'catalog';
const stateKey=`review-state-${params.get('group')}`;
const groupState=params.has('group')?sessionStorage.getItem(stateKey):null;
const groupRecord=JSON.parse(sessionStorage.getItem('review-groups') || '[]').find(g=>g.id===params.get('group'));
const visitor=(sessionStorage.getItem('review-booker') || '').toLowerCase();
const invitee=groupRecord && groupRecord.booker!==visitor;
const authView=['login','signup','recover','email','resetMail','resetForm','restored','verified','limited'].includes(view);
if(groupRecord && !authView && Number(sessionStorage.getItem('review-login-until'))<=Date.now()){
  params.set('resumeView',view);
  view='login';params.set('returnTo','account');
}else if(invitee && !authView){
  const mine=myBookings().find(g=>g.id===groupRecord.id)?.url.searchParams;
  if(!mine)view='denied';
  else {
    for(const k of ['mode','member','self'])params.set(k,mine.get(k));
    if(!['invited','cancel','cancelled','history','stream','placeRefunded'].includes(view) || (view==='stream' && mine.get('mode')!=='online'))view=mine.get('view');
    if(mine.get('view')==='history' && !['cancelled','placeRefunded'].includes(view))view='history';
  }
}
if(groupState && ['held','gateway','withdraw','waiting','pendingAccount'].includes(view)){
  if(groupState==='waiting' && ['held','gateway','withdraw'].includes(view)) view='pendingAccount';
  if(!['held','waiting'].includes(groupState)) view=groupState==='confirmed'?(params.get('self')==='0'?'owner':'account'):groupState;
}
const requestedView=view;
const seconds=params.has('seconds') ? Number(params.get('seconds')) : view==='noRefund'?86399:view==='tooLate'?1799:groupRecord?(instant(reviewRows.find(r=>r[7]===groupRecord.session))-Date.now())/1000:86400;
if(['cancel','cancelOther','noRefund','tooLate'].includes(view)){
  $('boundary-label').hidden=false;$('boundary').value=seconds;
  $('boundary').onchange=()=>{
    const url=new URL(location.href);url.searchParams.set('seconds',$('boundary').value);location.assign(url);
  };
  view=seconds<1800?'tooLate':seconds<86400?'noRefund':requestedView==='cancelOther'?'cancelOther':'cancel';
}
const session = params.get('session') || 'print-studio-repeat';
const eventRow = reviewRows.find(row=>row[7] === session) || reviewRows[1];
const [,,,,eventTitle,eventVenue] = eventRow;
const bookingState=groupState || params.get('booked');
const accountView = bookingState === 'waiting' ? 'pendingAccount' : bookingState === 'held' ? 'held' : params.get('self') === '0' ? 'owner' : 'account';
const groupKey=`review-group-${params.get('group')}`;
const members=JSON.parse(sessionStorage.getItem(groupKey) || '[]');
const member=members[Number(params.get('member') || 0)];
if(groupRecord && !authView && !invitee && ['participant','stream','cancel','cancelOther','noRefund','tooLate','invited','account','owner'].includes(view)){
  if(groupState!=='confirmed')view=groupState==='waiting'?'pendingAccount':groupState;
  else if(['stream','participant','invited','cancel','cancelOther','noRefund','tooLate'].includes(view)){
    if(member?.cancelled)view='history';
    else if(!member || (['participant','invited','stream'].includes(view) && !member.self))view='owner';
    else if(view==='stream' && !member.online)view='participant';
  }
}
const external = {
  email: [['Открыта действительная ссылка подтверждения','verified']],
  resetMail: [['Открыта действительная ссылка восстановления','resetForm']],
  waiting: [['Подтверждена своевременная оплата','paymentOK'],[english?'Late payment before start; all places available, no duplicates':'Поздняя оплата до начала; места есть для всех, дублей нет','restoredGroup'],[english?'Whole group cannot be restored':'Восстановить всю группу невозможно','refunding'],['Фактическое двойное подтверждение','manual']],
  pendingAccount: [['Подтверждена своевременная оплата','paymentOK']],
  refunding: [['Получено подтверждение возврата','refunded']],
  exportPending: [['Завершена подготовка','exportReady'],['Права не удалось проверить','unavailable']],
  held: [['Сервер подтвердил истечение брони','expired']],
  withdrawn: [[english?'Payment received after withdrawal':'Оплата поступила после отказа','refunding'],[english?'Gateway confirmed payment before withdrawal':'Шлюз подтвердил оплату до отказа','cancelOther']],
  unpublished: [[english?'Confirmed participant':'Подтверждённый участник','participant']],
  staff: [[english?'Capacity reduced below bookings':'Вместимость меньше числа записей','over'],['Права не удалось проверить','unavailable']],
  exportReady: [['Права не удалось проверить','unavailable']]
};
if(view==='cancelled' && member?.refund===true) external.cancelled=[['Получено подтверждение возврата','placeRefunded']];
function href(key) {
  if (key === 'roster') return `roster.html?${new URLSearchParams({lang:params.get('lang'),role:view==='admin'?'admin':view==='staff'||view==='over'?'staff':params.get('role') || 'staff'})}`;
  const query = new URLSearchParams(params);
  if(key==='card' && view==='expired'){
    for(const k of ['group','booked','count','self','mode','member','from','seconds','pending'])query.delete(k);
  }
  if(key==='privateCard'){
    query.set('publication','off');query.set('session',session);
    query.set('viewer',view==='owner'?'owner':['participant','invited'].includes(view)?'participant':'held');
    return `card.html?${query}`;
  }
  if(['account','owner','participant','history'].includes(key)){
    query.delete('member');query.delete('from');query.delete('seconds');
  }
  if(view==='verified' && key==='card' && params.get('returnTo')==='account') return myAccount().href;
  if(key==='cancelOther' || key==='cancel') query.set('from',view);
  if(['cancel','cancelOther','noRefund'].includes(view) && ['participant','owner'].includes(key) && ['admin','invited','account','owner','participant'].includes(params.get('from'))) key=params.get('from');
  if(key==='catalog') for(const k of [...query.keys()]) {
    if(!['lang','q','day','until','city','topic','available','dates'].includes(k)) query.delete(k);
  }
  if (key === 'gateway' || key === 'waiting') query.set('booked','waiting');
  if (['paymentOK','restoredGroup'].includes(key)) query.set('booked','confirmed');
  if (key === 'withdrawn' || key === 'expired') query.delete('booked');
  if (key === 'account' && params.get('self') === '0') key = 'owner';
  query.set('view', key);
  return key === 'card' ? `card.html?${query}` : `journey.html?${query}`;
}
for (const [key, [title]] of Object.entries(views)) {
  $('example').add(new Option((english ? viewEnglish[key]?.[0] || tr(title) : title) + (key === 'combined' ? (english?' (combined roles)':' (совмещённые роли)') : key === 'pendingAccount' ? (english?' (pending)':' (ожидание)') : key === 'noRefund' ? (english?' (no refund)':' (без возврата)') : ''), key));
}
$('example').value = view;
$('example').onchange = () => location.assign(href($('example').value));
if (external[view]) {
  $('response-label').hidden = false;
  $('response').add(new Option('Не получено',''));
  for (const [label,key] of external[view]) $('response').add(new Option(label,key));
  $('response').onchange = () => {
    const key=$('response').value;
    if(!key) return;
    if(key==='placeRefunded' && member){
      member.refund='done'; sessionStorage.setItem(groupKey,JSON.stringify(members));
    }
    if(groupState && ['paymentOK','restoredGroup','refunding','refunded','expired','manual','cancelOther'].includes(key)){
      sessionStorage.setItem(stateKey,['paymentOK','restoredGroup','cancelOther'].includes(key)?'confirmed':key);
    }
    if(['expired','refunding','refunded'].includes(key) && members.length){
      for (const m of members) m.cancelled=true;
      sessionStorage.setItem(groupKey,JSON.stringify(members));
    }
    if(view==='withdrawn' && key==='cancelOther'){
      for(const m of members) m.cancelled=false;
      sessionStorage.setItem(groupKey,JSON.stringify(members));
      params.set('booked','confirmed');
    }
    if(view==='unpublished')params.set('publication','off');
    location.assign(href(key));
  };
}
if (view === 'catalog') {
  $('catalog').hidden = false;
  $('role-label').hidden=false;
  $('role').value=params.get('role') || '';
  $('role').onchange=()=>{
    const url=new URL(location.href); url.searchParams.set('role',$('role').value);location.assign(url);
  };
  const f = $('filters').elements;
  $('zones-label').hidden=false;
  $('zones').value=clockExamples?'zones':'';
  $('zones').onchange=()=>{
    const url=new URL(location.href);url.searchParams.set('dates',$('zones').value);location.assign(url);
  };
  if(clockExamples){
    const dates=document.createElement('input');dates.type='hidden';dates.name='dates';dates.value='zones';$('filters').append(dates);
    for (const city of ['Калининград','Владивосток']) f.city.add(new Option(tr(city),city));
  }
  for (const key of ['q', 'day','until', 'topic','lang']) f[key].value = params.get(key) || '';
  f.city.multiple=true; f.city.size=3;
  for(const opt of f.city.options) opt.selected=params.getAll('city').includes(opt.value);
  const cities=params.getAll('city').filter(Boolean);
  for (const opt of [...f.city.options,...f.topic.options]) opt.value = opt.value;
  f.available.checked = params.has('available');
  const found = reviewRows.toSorted((a,b)=>instant(a)-instant(b)).filter(row => {
    const [day,city,,,title,,label,id,,topic=label]=row;
    const description = topic === 'Печать' ? 'Открытая встреча о ручной печати: от эскиза до первого оттиска.' : 'Встреча о том, что планы и фотографии рассказывают об истории улиц.';
    const date = `2027-03-${day}`;
    return instant(row) > Date.now()
      && (!cities.length || cities.includes(city)) && (!f.topic.value || topic === f.topic.value)
      && (!f.day.value || f.day.value <= date) && (!f.until.value || date <= f.until.value) && (!f.available.checked || id.startsWith('print-studio'))
      && `${tr(title)} ${tr(description)}`.toLowerCase().includes(f.q.value.trim().toLowerCase());
  });
  $('count').textContent = found.length ? `${english?'Events':'Встреч'}: ${found.length}` : tr('Встречи не найдены');
  for (const [day, sessions] of Object.entries(Object.groupBy(found, row=>row[0]))) {
    const section = document.createElement('section'); section.className = 'day';
    const date = document.createElement('h2'); date.className = 'date';
    date.innerHTML = `<strong>${day}</strong><span>марта</span>`;
    const cities = document.createElement('div');
    for (const [city, events] of Object.entries(Object.groupBy(sessions, row=>row[1]))) {
      const group = document.createElement('section'); group.className = 'city';
      if(params.getAll('city').filter(Boolean).length!==1){
        const place = document.createElement('h3'); place.textContent = city; group.append(place);
      }
      for (const [, , time, zone, title, venue, , id] of events) {
        const line = document.createElement('article'), link = document.createElement('a');
        line.className = 'entry';
        const when = document.createElement('time'); when.className = 'clock';
        when.textContent = time;
        const info = document.createElement('div'), head = document.createElement('h4'), meta = document.createElement('p');
        meta.className = 'meta'; meta.textContent = `${tr(venue)}, ${tr(city==='Онлайн'?'Москва':city)} (${zone})`;
        link.textContent = title;
        const query=new URLSearchParams(params);query.set('session',id);query.set('guest','1');link.href=`card.html?${query}`;
        head.append(link); info.append(head,meta); line.append(when,info); group.append(line);
      }
      cities.append(group);
    }
    section.append(date,cities); $('matches').append(section);
  }
} else {
  $('detail').hidden = false;
  const [title, body, ...actions] = views[view];
  $('heading').textContent = english ? viewEnglish[view][0] : title;
  $('message').textContent = english ? viewEnglish[view][1] : body;
  if(params.get('returnTo')==='account' && ['login','verified'].includes(view)){
    if(view==='login') $('heading').textContent=english?'Sign in':'Войти';
    $('message').hidden=true;
  }
  if (['cancel','cancelOther'].includes(view) && !english) $('message').append(' Возврат плательщику тем же способом оплаты.');
  if (params.get('session') === 'print-studio' && ['cancel','cancelOther','noRefund'].includes(view)) {
    $('message').textContent = 'Участие бесплатное. Остальные места сохранятся.';
  }
  if (view === 'fallback') {
    if(!english) $('heading').textContent='Описание мероприятия';
    $('message').lang = 'ru';
    if(english){
      const note = document.createElement('small'); note.textContent = 'Original in Russian';
      $('message').before(note);
    }
  }
  const aside = $('detail').querySelector('aside');
  const emptyAccount=view==='account' && params.get('returnTo')==='account' && !groupRecord;
  if(emptyAccount){
    aside.hidden=true;$('message').textContent=english?'No registrations.':'Записей нет.';
  }
  aside.querySelector('h2').textContent = tr(eventTitle);
  aside.querySelector('p').textContent = when(eventRow);
  aside.querySelector('p+p').textContent = tr(params.get('format')==='online'?'Онлайн':eventVenue);
  if (!session.startsWith('print-studio')) aside.querySelector('img').src='../../../../prototypes/themes/b/plan.svg';
  if (!['catalog','login','signup','recover','email','resetMail','resetForm','restored','verified','limited'].includes(view)) {
    const local = instant(eventRow);
    const p = document.createElement('p');
    p.textContent = (english?'Your time: ':'Ваше время: ')+new Intl.DateTimeFormat(english?'en-GB':'ru-RU',{dateStyle:'medium',timeStyle:'long'}).format(local);
    aside.append(p);
  }
  if(view==='participant') $('message').textContent = params.get('mode')==='hall' ? tr('Зал') : tr('Онлайн');
  if(view==='held') {
    const count=Number(params.get('count'))||1;
    $('message').append(english?` Reservation: 15 minutes. Total: RUB ${count*125}. Retrying payment does not extend the reservation.`:` Бронь на 15 минут. Итого: ${count*125} ₽. Повтор оплаты не продлевает срок.`);
    if(groupRecord?.created){
      const end=new Intl.DateTimeFormat(english?'en-GB':'ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(groupRecord.created+900000);
      $('message').append(english?` Reserved until ${end}, Moscow.`:` Бронь до ${end}, Москва.`);
    }
  }
  if (['denied','unavailable','empty','exportPending'].includes(view)) $('detail').querySelector('aside').hidden = true;
  if(view==='noRefund' && requestedView==='cancelOther') $('heading').textContent=english?viewEnglish.cancelOther[0]:views.cancelOther[0];
  for (const [label, key] of actions) {
    if(emptyAccount)continue;
    if(invitee && key==='account')continue;
    if(key==='stream' && (params.get('mode')==='hall' || params.get('self')==='0')) continue;
    if(members.length && ((view==='owner' && key==='cancelOther') || (view==='account' && key==='participant' && members[0]?.cancelled))) continue;
    const link = document.createElement('a');
    link.className = 'btn outlined'; link.href = href(key); link.textContent = view==='noRefund' && requestedView==='cancelOther' && key==='cancelled'?tr('Отменить место'):label;
    if((key==='cancelled' && member) || (key==='withdrawn' && members.length)) link.onclick=e=>{
      if(groupRecord && Number(sessionStorage.getItem('review-login-until'))<=Date.now()){
        e.preventDefault();location.reload();return;
      }
      if(key==='withdrawn'){
        for(const m of members) m.cancelled=true;
        sessionStorage.setItem(groupKey,JSON.stringify(members));
        sessionStorage.setItem(stateKey,'withdrawn');return;
      }
      if(groupRecord && !params.has('seconds')){
        const remaining=(instant(eventRow)-Date.now())/1000;
        if(remaining<1800 || (session!=='print-studio' && (remaining>=86400)!==(seconds>=86400))){
          e.preventDefault();location.reload();return;
        }
      }
      member.cancelled=true;
      member.refund=session!=='print-studio' && seconds>=86400;
      sessionStorage.setItem(groupKey,JSON.stringify(members));
    };
    if(key==='waiting' && groupState) link.onclick=()=>sessionStorage.setItem(stateKey,'waiting');
    $('actions').append(link);
  }
  if(['participant','owner','invited','held'].includes(view) && params.get('publication')==='off'){
    const link=document.createElement('a');link.className='btn outlined';link.textContent=tr('Карточка');link.href=href('privateCard');$('actions').append(link);
  }
  if(view==='cancelled' && member?.refund===true){
    $('message').append(english?' Refund for this place in progress.':' Возврат за это место в процессе.');
  }
  if(members.length && ['account','owner','held','cancel','cancelOther','noRefund','cancelled','history'].includes(view)){
    const list=document.createElement('ul');
    for (const [i,m] of members.entries()){
      if(invitee && m!==member)continue;
      if(['cancel','cancelOther','noRefund','cancelled'].includes(view) && member!==m) continue;
      if(view==='history' ? !m.cancelled : view!=='cancelled' && m.cancelled) continue;
      const item=document.createElement('li');
      item.textContent=`${m.name} · ${m.email} · ${tr(m.online?'Онлайн':'Зал')} `;
      if(view==='history' && m.refund) item.append(m.refund==='done'?tr('Возврат подтверждён.'):tr('Возврат в процессе'));
      if(!m.self && ['owner','account'].includes(view)){
        const link=document.createElement('a'), url=new URL(href('cancelOther'),location.href);
        url.searchParams.set('member',i);
        link.href=url;link.textContent=tr('Отменить место коллеги');item.append(link);
      }
      list.append(item);
    }
    if(list.childElementCount){
      $('message').after(list);
      if(view==='history') $('message').textContent=english?'Cancelled places':'Отменённые места';
    }
  }
  if(['account','owner','held','pendingAccount','history','invited'].includes(view) && params.has('group')){
    const others=myBookings();
    for (const g of others){
      if(g.id===params.get('group'))continue;
      const url=g.url;
      const link=document.createElement('a');link.href=url;link.className='btn outlined';
      link.textContent=tr((reviewRows.find(r=>r[7]===url.searchParams.get('session')) || reviewRows[1])[4])+' · '+(english?'Group':'Группа')+' '+(others.indexOf(g)+1);
      $('actions').append(link);
    }
  }
  if (['login','signup','recover','limited','resetForm'].includes(view)) {
    $('identity').hidden = false;
    if(['login','signup','resetForm'].includes(view)){
      const field = document.createElement('label'), password = document.createElement('input');
      field.textContent=tr('Пароль'); password.type='password'; password.required=true;
      password.autocomplete=view==='login'?'current-password':'new-password'; field.append(password);
      $('identity').querySelector('button').before(field);
      if(view==='resetForm') $('identity').firstElementChild.remove();
    }
    $('identity').onsubmit = e => {
      e.preventDefault();
      if (view === 'limited') {
        $('message').textContent = tr('Вход пока ограничен. Адрес сохранён, место не забронировано.');
        return;
      }
      if(['signup','login'].includes(view)) sessionStorage.setItem('review-pending-email',$('identity').querySelector('[type=email]').value);
      location.assign(href(view === 'signup' ? 'email' : view === 'recover' ? 'resetMail' : view === 'resetForm' ? 'restored' : 'verified'));
    };
  }
  document.title = `${$('heading').textContent} | EventHub`;
  $('heading').focus();
}
if(view==='verified'){
  const email=sessionStorage.getItem('review-pending-email');
  if(email){sessionStorage.setItem('review-booker',email);sessionStorage.removeItem('review-pending-email');}
  sessionStorage.setItem('review-login-until', Date.now()+86400000);
  if(params.get('returnTo')==='account'){
    const booking=myBookings().find(g=>g.id===params.get('group'));
    let target=booking?.url || myAccount();
    if(booking && Object.hasOwn(views,params.get('resumeView'))){
      target=new URL(location.href);
      target.searchParams.set('view',params.get('resumeView'));
      target.searchParams.delete('resumeView');
      target.searchParams.delete('returnTo');
    }
    const link=$('actions').querySelector('a');
    link.href=target.href;link.textContent=tr('Продолжить');
  }
}
for (const link of document.querySelectorAll('a[href="?view=catalog"]')) {
  link.href = link.closest('.status') ? `journey.html?lang=${params.get('lang')}` : href('catalog');
}
const activeAccounts={waiting:'pendingAccount',pendingAccount:'pendingAccount',held:'held',refunding:'refunding',refunded:'refunded',withdrawn:'withdrawn',manual:'manual',expired:'expired',paymentOK:accountView,restoredGroup:accountView,account:accountView,owner:'owner',cancelled:accountView};
if(params.has('group') && !invitee && activeAccounts[view]){
  const accountUrl=new URL(location.href);
  accountUrl.searchParams.set('view',activeAccounts[view]);
  accountUrl.searchParams.delete('member');accountUrl.searchParams.delete('from');accountUrl.searchParams.delete('seconds');
  sessionStorage.setItem('review-account',accountUrl.href);
  sessionStorage.setItem(`review-account-${params.get('group')}`,accountUrl.href);
}
const accountUrl=myAccount();
accountUrl.searchParams.set('lang',params.get('lang'));
if(view==='catalog'){
  if(params.get('role') && Object.hasOwn(views,params.get('role'))) {
    accountUrl.search=new URLSearchParams({lang:params.get('lang'),view:params.get('role')});
  } else if(!sessionStorage.getItem('review-account') && Number(sessionStorage.getItem('review-login-until'))<=Date.now()){
    accountUrl.search=new URLSearchParams({lang:params.get('lang'),view:'login',returnTo:'account'});
  }
}
document.querySelector('a[href="?view=account"]').href=accountUrl;
translateMarkup(document.body);
if(view==='catalog') document.title=`${tr('Расписание встреч')} | EventHub`;
if(view==='fallback') $('message').textContent=views.fallback[1];
