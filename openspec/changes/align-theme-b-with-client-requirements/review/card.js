const el = id => document.getElementById(id);
const dialog = el('participation'), form = el('party'), people = el('people');
const index = id => el(id).selectedIndex;
const free = () => index('session') === 1;
const messages = ['Зал и онлайн доступны', 'Загружаем остаток мест', 'Остаток мест неизвестен',
  'Запись ещё не открыта', 'В зале нет свободных мест. Онлайн доступен', 'Запись закрыта',
  'Мероприятие не найдено', 'Мероприятие снято с публикации', 'Не удалось загрузить мероприятие'];
let locked = false;
const context = new URLSearchParams(location.search);
setLanguageLinks();
context.set('lang',english?'en':'ru');
const archive = reviewRows.find(row=>row[7]===context.get('session') && row[7].startsWith('city-archive'));
let restoredAccount;
function activePlaces(){
  if(!context.has('guest')) return [];
  const session=free()?'print-studio':'print-studio-repeat';
  return JSON.parse(sessionStorage.getItem('review-groups') || '[]').filter(g=>g.session===session).flatMap(g=>
    JSON.parse(sessionStorage.getItem(`review-group-${g.id}`) || '[]').filter(m=>!m.cancelled).map(m=>({...m,booker:g.booker})));
}
function nextView(key, label) {
  const link = el('next-view');
  link.hidden = !key;
  if (!key) return;
  const query = new URLSearchParams(context);
  query.set('view', key);
  query.set('session', free() ? 'print-studio' : 'print-studio-repeat');
  if(['account','owner','held'].includes(key)){
    query.set('self',Number(el('self').checked));
    query.set('mode',el('self-mode').querySelector('select').selectedIndex?'online':'hall');
    query.set('booked',key==='held'?'held':'confirmed');
    query.set('count',Number(el('self').checked)+people.childElementCount);
    query.set('group',context.get('group') || '');
  }
  link.href = restoredAccount || `journey.html?${query}`;
  link.textContent = tr(label);
}
let next = [];
function card() {
  const row=archive || reviewRows[free()?0:1];
  const until=el('seconds').value || (instant(row)-Date.now())/1000;
  const opening=el('example-opening').value;
  const openingAt=opening && Date.parse(`${opening}:00+${(el('format').value==='online'?'03':row[3].slice(4).padStart(2,'0'))}:00`);
  const state = index('state')===0 && until!=='' && Number(until)<=(free()?0:900) ? 5 :
    index('state')===0 && openingAt>Date.now()?3:
    index('state')===0 && activePlaces().some(m=>!m.online)?4:index('state');
  el('event').hidden = state >= 6;
  el('failure').hidden = state < 6;
  el('failure').textContent = messages[state];
  el('retry').hidden=![2,8].includes(state);
  el('name').textContent = 'Студия печатной графики' + (free() ? '' : ': второй сеанс');
  const kind=el('format').value;
  el('event-format').textContent=tr({hybrid:'Гибридный',hall:'Очный',online:'Онлайн'}[kind]);
  el('when').textContent = when(row);
  const place=el('event').querySelectorAll('dd')[2];
  place.firstChild.data=tr(kind==='online'?'Онлайн':row[1]);
  place.querySelector('span').hidden=kind==='online';
  el('price').textContent = free() ? 'Бесплатно' : '125 ₽ за участника';
  el('status').textContent = messages[state];
  el('open').disabled = ![0, 4].includes(state);
  el('open').textContent = ['Записаться', 'Войти для записи', 'Подтвердить email'][index('access')];
  el('opening').hidden=false;
  el('opening-time').textContent=el('example-opening').value ? `${el('example-opening').value.replace('T',', ')} · ${tr(kind==='online'?'Москва':row[1])} (${kind==='online'?'UTC+3':row[3]})` : tr('Не указано');
  if(state===0) el('status').textContent=english?'Hall: 1 place available. Online: no limit.':'Зал: 1 свободное место. Онлайн: без ограничения.';
  if(kind==='hall' && [0,4].includes(state)){
    el('status').textContent=tr(state===4?'Нет свободных мест':'Зал: 1 свободное место.');
    el('open').disabled=state===4;
  }
  if(kind==='online' && [0,4].includes(state)) el('status').textContent=tr('Онлайн: без ограничения.');
  if(archive){
    const [,city,,,title,venue]=archive;
    el('name').textContent=title;
    el('when').textContent=when(archive);
    const article=el('event');
    article.querySelector('.intro').textContent='Встреча о том, что планы и фотографии рассказывают об истории улиц.';
    article.querySelector('dd').textContent='История';
    const place=article.querySelectorAll('dd')[2]; place.firstChild.data=tr(city);place.querySelector('span').textContent=venue;
    article.querySelector('.event-art').src='../../../../prototypes/themes/b/plan.svg';
    article.querySelector('ol').firstElementChild.textContent='Разбор архивных планов';
    article.querySelector('ol').lastElementChild.textContent='Обсуждение находок';
    article.querySelector('.reading section:last-child h2').textContent='Ведущий';
    article.querySelector('.reading section:last-child p').textContent='Олег Лапин';
    el('price').textContent='Условия участия уточняются';el('status').textContent=messages[2];el('open').disabled=true;
    el('session').closest('label').hidden=true;
  }
  if(context.get('publication')==='off'){
    const viewer=context.get('viewer');
    const booking=context.has('group')?myBookings().find(g=>g.id===context.get('group')):null;
    const related=context.has('group')?Boolean(booking):['held','participant','owner'].includes(viewer);
    el('event').hidden=!related;el('failure').hidden=related;el('failure').textContent=messages[7];
    el('private-account').hidden=!related;
    el('retry').hidden=true;el('open').disabled=true;el('status').textContent=messages[7];
    if(related){
      const link=el('private-account'),query=new URLSearchParams(context);query.set('view',viewer);
      link.hidden=false;link.textContent=tr(viewer==='held'?'Моя бронь':viewer==='owner'?'Мои мероприятия':'Моё участие');link.href=booking?.url || `journey.html?${query}`;
    }
  }
  translateMarkup(document.body);
  document.title=`${el('event').hidden?el('failure').textContent:el('name').textContent} | EventHub`;
}
function totals() {
  const count = Number(el('self').checked) + people.childElementCount;
  el('self-mode').hidden = !el('self').checked;
  el('self-name-label').hidden=!el('self').checked || !context.has('guest');
  el('self-name').required=!el('self-name-label').hidden;
  el('add').disabled = count >= 10;
  el('self').disabled = people.childElementCount === 10;
  el('total').textContent = english ? `Participants: ${count}. ${free()?'Free':`Total: RUB ${count*125}`}` : `Участников: ${count}. ` + (free() ? 'Бесплатно' : `Итого: ${count * 125} ₽`);
  el('submit').disabled = !count || locked;
}
function format(select) {
  select.options[0].disabled = el('format').value==='online' || index('state') === 4 || activePlaces().some(m=>!m.online);
  select.options[1].disabled=el('format').value==='hall';
  select.selectedIndex = Number(select.options[0].disabled);
}
el('add').onclick = () => {
  const row = el('person').content.firstElementChild.cloneNode(true);
  format(row.querySelector('select'));
  people.append(row);
  translateMarkup(row);
  row.querySelector('button').onclick = () => { row.remove(); totals(); el('add').focus(); };
  totals();
  row.querySelector('input').focus();
};
el('open').onclick = () => {
  const access = index('access');
  el('confirm-title').textContent = access || locked ? el('open').textContent : 'Участники записи';
  el('meeting').textContent = `${el('name').textContent}. ${el('when').textContent}`;
  el('result').textContent = ['', 'Для записи нужен вход с подтверждённым email.', 'Подтвердите адрес заказчика перед записью.'][access];
  form.hidden = Boolean(access) || locked;
  if (locked) el('result').textContent = el('status').textContent;
  if (access) nextView(access === 1 ? 'login' : 'email', access === 1 ? 'Перейти ко входу' : 'Подтверждение адреса');
  else nextView(...next);
  totals();
  translateMarkup(dialog);
  dialog.showModal();
};
dialog.querySelector('.dismiss').onclick = () => dialog.close();
el('retry').onclick=()=>{
  const previous=index('state');
  el('state').selectedIndex=1;card();
  el('status').focus();
  // Без нового ответа источника повтор не подтверждает наличие места.
  setTimeout(()=>{
    if(index('state')!==1)return;
    el('state').selectedIndex=previous;card();el('retry').focus();
  },350);
};
dialog.onclose = () => el('open').focus();
form.oninput = () => {
  for (const input of people.querySelectorAll('input')) input.setCustomValidity('');
  el('result').textContent = '';
  totals();
};
form.onsubmit = event => {
  event.preventDefault();
  if (locked) return;
  if(context.has('guest') && Number(sessionStorage.getItem('review-login-until'))<=Date.now()){
    el('access').selectedIndex=1;form.hidden=true;
    el('result').textContent=tr('Для записи нужен вход с подтверждённым email.');
    nextView('login','Перейти ко входу');el('next-view').focus();return;
  }
  card();
  if(el('open').disabled || el('event').hidden){
    el('result').textContent=el('event').hidden?el('failure').textContent:el('status').textContent;
    return;
  }
  const emails = new Set(el('self').checked ? [(sessionStorage.getItem('review-booker') || 'guest@example.test').toLowerCase()] : []);
  if(el('self-name').required && !el('self-name').value.trim()){
    el('self-name').value='';el('self-name').reportValidity();return;
  }
  for (const input of people.querySelectorAll('[type=email]')) {
    const name=input.closest('fieldset').querySelector('input');
    if(!name.value.trim()){name.value='';name.reportValidity();return;}
    const email = input.value.trim().toLowerCase();
    if (emails.has(email)) {
      input.setCustomValidity(tr('Этот участник уже указан.'));
      input.reportValidity();
      return;
    }
    emails.add(email);
  }
  const count = Number(el('self').checked)+people.childElementCount;
  const hall = Number(el('self').checked && !el('self-mode').querySelector('select').selectedIndex)+
    [...people.querySelectorAll('select')].filter(s=>!s.selectedIndex).length;
  const booker=(sessionStorage.getItem('review-booker') || 'guest@example.test').toLowerCase();
  const session=free()?'print-studio':'print-studio-repeat';
  const saved=JSON.parse(sessionStorage.getItem('review-groups') || '[]');
  const active=activePlaces();
  const used=active.filter(m=>m.booker===booker).length+Number(el('existing').value);
  const answer = used+count>10 ? 2 : active.some(m=>emails.has(m.email.toLowerCase())) ? 5 : index('answer')===0 && hall>1-active.filter(m=>!m.online).length ? 1 : index('answer');
  const message = [free() ? 'Запись подтверждена' : 'Места забронированы на 15 минут',
    'Для всей группы не хватает мест в зале. Никто не записан.',
    'Вместе с действующими записями и бронями получится больше 10 мест. Группа не оформлена.',
    'Результат записи пока неизвестен. Ожидаем сверки с сервером.',
    'Сервис перегружен. Состав сохранён, попробуйте ещё раз.','Этот email уже записан. Группа не оформлена.'][answer];
  el('result').textContent = tr(message);
  if(answer===4) el('answer').selectedIndex=0;
  if (answer === 0 || answer === 3) {
    locked = true;
    form.hidden = true;
    el('status').textContent = message;
    el('open').textContent = 'Статус записи';
    next = answer === 3 ? [] : [free() ? (el('self').checked ? 'account' : 'owner') : 'held', free() ? 'Мои мероприятия' : 'Перейти к брони'];
    if(answer===0){
      const id=crypto.randomUUID();
      const members=[...people.children].map(row=>({name:row.querySelector('input').value,email:row.querySelector('[type=email]').value,online:Boolean(row.querySelector('select').selectedIndex)}));
      if(el('self').checked) members.unshift({name:el('self-name').value.trim() || (english?'You':'Вы'),email:sessionStorage.getItem('review-booker') || 'guest@example.test',online:Boolean(el('self-mode').querySelector('select').selectedIndex),self:true});
      sessionStorage.setItem(`review-group-${id}`,JSON.stringify(members));context.set('group',id);
      sessionStorage.setItem(`review-state-${id}`,free()?'confirmed':'held');
      if(context.has('guest')) sessionStorage.setItem('review-groups',JSON.stringify([...saved,{id,booker,session,created:Date.now()}]));
    }
    nextView(...next);
    if(answer===0) {
      sessionStorage.setItem('review-account',el('next-view').href);
      sessionStorage.setItem(`review-account-${context.get('group')}`,el('next-view').href);
      el('my-events').href=el('next-view').href;
      const current=new URL(location.href);
      current.searchParams.set('group',context.get('group'));
      history.replaceState(null,'',current);setLanguageLinks();
    }
    if (answer === 3) {
      const current = new URL(location.href);
      current.searchParams.set('pending','1');
      current.searchParams.set('session', free() ? 'print-studio' : 'print-studio-repeat');
      current.searchParams.set('lang',context.get('lang'));
      history.replaceState(null,'',current);
      setLanguageLinks();
    }
  }
  el('result').focus();
  translateMarkup(document.body);
};
function reset() {
  restoredAccount=null;
  locked = false;
  next = [];
  people.replaceChildren();
  form.reset();
  format(el('self-mode').querySelector('select'));
  el('submit').textContent = free() ? 'Подтвердить запись' : 'Забронировать группу';
  card();
}
document.querySelector('.examples').onchange = () => {
  const current = new URL(location.href);
  current.searchParams.delete('pending');
  current.searchParams.delete('group');context.delete('group');
  current.searchParams.set('session',archive?.[7] || (free()?'print-studio':'print-studio-repeat'));
  current.searchParams.set('format',el('format').value);context.set('format',el('format').value);
  history.replaceState(null,'',current);
  setLanguageLinks();
  reset();
};
if (context.has('session')) el('session').selectedIndex = Number(context.get('session') === 'print-studio');
if(['online','hall','hybrid'].includes(context.get('format'))) el('format').value=context.get('format');
else if(archive?.[1]==='Онлайн') el('format').value='online';
if(context.has('session') && !reviewRows.some(row=>row[7]===context.get('session'))) el('state').selectedIndex=6;
if (context.get('guest') === '1' && Number(sessionStorage.getItem('review-login-until'))<=Date.now()) el('access').selectedIndex = 1;
const selection = new URLSearchParams(context);
for (const key of [...selection.keys()]) if(!['lang','q','day','until','city','topic','available','dates'].includes(key)) selection.delete(key);
for (const link of document.querySelectorAll('a[href="journey.html"]')) link.href = `journey.html?${selection}`;
const accountUrl=myAccount();
accountUrl.searchParams.set('lang',context.get('lang'));
el('my-events').href=accountUrl;
reset();
const previousGroup=myBookings().find(g=>g.id===context.get('group'));
if(context.has('group') && (!context.has('guest') || previousGroup) && sessionStorage.getItem(`review-account-${context.get('group')}`)){
  locked=true;el('access').selectedIndex=0;
  el('open').disabled=false;
  el('status').textContent=tr('Статус записи');el('open').textContent=tr('Статус записи');
  const address=previousGroup?.url || new URL(sessionStorage.getItem(`review-account-${context.get('group')}`));
  address.searchParams.set('lang',context.get('lang'));
  next=['account','Мои мероприятия'];
  restoredAccount=address.href;
}
if (context.has('pending')) {
  locked = true;
  el('open').disabled=false;
  el('access').selectedIndex = 0;
  el('status').textContent = 'Результат записи пока неизвестен. Ожидаем сверки с сервером.';
  el('open').textContent = 'Статус записи';
  translateMarkup(document.body);
}
setInterval(()=>{if(!locked && context.has('guest'))card();},4000);
