// Текст интерфейса макета; значения фильтров и адреса страниц не переводятся.
const english = new URLSearchParams(location.search).get('lang') === 'en';
const labels = {
  'Каталог':'Catalogue','Мои мероприятия':'My events','Расписание встреч':'Event schedule',
  'Условия просмотра':'Preview settings','Пример':'Scenario','Внешнее событие в примере':'External event in this scenario',
  'Поиск по названию и описанию':'Search titles and descriptions','Дата':'Date','Дата с':'From','Дата по':'To',
  'Город':'City','Все города':'All cities','Казань':'Kazan','Екатеринбург':'Yekaterinburg','Онлайн':'Online',
  'Тема':'Topic','Все темы':'All topics','Печать':'Printmaking','История':'History','Есть места':'Seats available',
  'Применить':'Apply','Сбросить фильтры':'Reset filters','Встречи не найдены':'No events match these filters',
  'марта':'March','Продолжить':'Continue','‹ К расписанию':'Back to schedule',
  'Сеанс':'Session','Второй, 125 ₽':'Second session, RUB 125','Первый, бесплатно':'First session, free',
  'Карточка':'Event details','Запись открыта':'Registration open','Загрузка':'Loading','Остаток неизвестен':'Availability unknown',
  'Ещё не открыта':'Not open yet','В зале нет мест':'Hall full','Запись закрыта':'Registration closed',
  'Не найдено (404)':'Not found (404)','Снято с публикации (410), посторонний':'Unpublished (410), public visitor',
  'Источник недоступен':'Source unavailable','Допуск':'Access','Подтверждённый заказчик':'Verified booker','Гость':'Guest',
  'Email не подтверждён':'Unverified email','Ответ при оформлении':'Registration response','Группа оформлена':'Group accepted',
  'Недостаточно мест в зале':'Not enough hall seats','Превышен суммарный предел 10':'Combined limit of 10 exceeded',
  'Ответ потерян':'Response lost','Сервис перегружен, команда отклонена':'Service busy, request rejected',
  'Когда':'When','Где':'Where','Ведущая':'Speaker','Программа':'Programme','Мастерская на набережной':'Riverside workshop',
  'Анна Белова':'Anna Belova','Знакомство с мастерской':'Introduction to the workshop','Показ печатных техник':'Printmaking demonstration',
  'Студия печатной графики':'Printmaking studio','Студия печатной графики: второй сеанс':'Printmaking studio: second session',
  'Как читать городской архив':'Reading the city archives','Как читать городской архив: дополнительная встреча':'Reading the city archives: extra session',
  'Читальный зал':'Reading room','Участники записи':'Registration participants','Я участвую':'Include me',
  'Мой формат':'My attendance','Зал':'In person','Формат':'Attendance','Коллега':'Colleague','Имя':'Name',
  'Добавить коллегу':'Add a colleague','Убрать коллегу':'Remove colleague','Закрыть':'Close','Записаться':'Register',
  'Бесплатно':'Free','125 ₽ за участника':'RUB 125 per participant','Подтвердить запись':'Confirm registration',
  'Забронировать группу':'Reserve group places','Подтвердить email':'Verify email','Войти для записи':'Sign in to register',
  'Перейти ко входу':'Go to sign-in','Подтверждение адреса':'Verify address','Статус записи':'Registration status',
  'Запись подтверждена':'Registration confirmed','Перейти к брони':'View reservation','Места забронированы на 15 минут':'Places reserved for 15 minutes',
  'Загружаем остаток мест':'Checking hall availability','Остаток мест неизвестен':'Hall availability is unknown',
  'Запись ещё не открыта':'Registration has not opened yet','В зале нет свободных мест. Онлайн доступен':'Hall full. Online attendance is available',
  'Мероприятие не найдено':'Event not found','Мероприятие снято с публикации':'Event unpublished','Не удалось загрузить мероприятие':'Could not load event',
  'Для записи нужен вход с подтверждённым email.':'Sign in with a verified email to register.',
  'Подтвердите адрес заказчика перед записью.':'Verify the booker’s email before registering.',
  'Для всей группы не хватает мест в зале. Никто не записан.':'There are not enough hall seats for the entire group. Nobody has been registered.',
  'Вместе с действующими записями и бронями получится больше 10 мест. Группа не оформлена.':'This would exceed 10 places across active registrations and reservations. The group was not registered.',
  'Результат записи пока неизвестен. Ожидаем сверки с сервером.':'Registration status is unknown. Awaiting a server update.',
  'Сервис перегружен. Состав сохранён, попробуйте ещё раз.':'The service is busy. Your group details have been kept. Try again.',
  'Этот участник уже указан.':'This participant is already listed.',
  'Действующие места заказчика':'Booker’s existing places','Открытие записи':'Registration opens',
  'Открытая встреча о ручной печати: от эскиза до первого оттиска.':'An open printmaking workshop, from the first sketch to the first print.',
  'Встреча о том, что планы и фотографии рассказывают об истории улиц.':'Explore the history of streets through maps and photographs.',
  'Пароль':'Password','Название мероприятия':'Event title','Вернуться ко входу':'Back to sign-in',
  'Восстановить доступ':'Recover access','Создать аккаунт':'Create an account','Подтвердить изменение':'Confirm password change',
  'Продолжить запись':'Continue registration','Перейти к оплате':'Continue to payment','Отказаться от брони':'Withdraw reservation',
  'Вернуться в EventHub':'Return to EventHub','Оставить бронь':'Keep reservation','Отказаться от всей брони':'Withdraw entire reservation',
  'Вернуться к расписанию':'Back to schedule','Статус оплаты':'Payment status','К мероприятию':'Event details',
  'Моё участие':'My place','Актуальные':'Current events','Открыть трансляцию':'Open stream','Отменить моё участие':'Cancel my place',
  'Отменить место коллеги':'Cancel a colleague’s place','Оставить место':'Keep place','Отменить место':'Cancel place',
  'Моя бронь':'My reservation','Список участников':'Participant list','Отмена участия':'Cancel a place',
  'Мои мероприятия организатора':'Events I organise','Пример отзыва перед скачиванием':'Preview access revoked before download',
  'Вернуться к списку':'Back to list','Не получено':'None received','Подтверждена своевременная оплата':'On-time payment confirmed',
  'Открыта действительная ссылка подтверждения':'Valid verification link opened','Открыта действительная ссылка восстановления':'Valid recovery link opened',
  'Восстановлена вся группа':'Whole group restored','Назначен полный возврат':'Full refund initiated',
  'Фактическое двойное подтверждение':'Two confirmations received','Получено подтверждение возврата':'Refund confirmed',
  'Завершена подготовка':'Export completed','Права не удалось проверить':'Access verification unavailable',
  'Сервер подтвердил истечение брони':'Server confirmed expiry','Участие бесплатное. Остальные места сохранятся.':'This place is free. Other places are unchanged.',
  'Вход пока ограничен. Адрес сохранён, место не забронировано.':'Sign-in is still limited. Your email has been kept; no place was reserved.'
};
const tr = text => english ? (labels[text] ?? text) : text;
function myBookings(){
  if(Number(sessionStorage.getItem('review-login-until'))<=Date.now())return [];
  const email=(sessionStorage.getItem('review-booker') || '').toLowerCase();
  return JSON.parse(sessionStorage.getItem('review-groups') || '[]').flatMap(g=>{
    const stored=sessionStorage.getItem(`review-account-${g.id}`);
    if(!stored)return [];
    const url=new URL(stored);url.searchParams.set('lang',english?'en':'ru');
    if(g.booker!==email){
      const members=JSON.parse(sessionStorage.getItem(`review-group-${g.id}`) || '[]');
      const i=members.findIndex(m=>m.email.toLowerCase()===email);
      if(i<0 || sessionStorage.getItem(`review-state-${g.id}`)!=='confirmed')return [];
      url.searchParams.set('view',members[i].cancelled?'history':'invited');
      url.searchParams.set('member',i);
      url.searchParams.set('mode',members[i].online?'online':'hall');
      url.searchParams.set('self','1');
    }
    return [{id:g.id,url}];
  }).reverse().sort((a,b)=>Number(a.url.searchParams.get('view')==='history')-Number(b.url.searchParams.get('view')==='history'));
}
function myAccount(){
  return myBookings()[0]?.url || new URL(`journey.html?lang=${english?'en':'ru'}&returnTo=account&view=${Number(sessionStorage.getItem('review-login-until'))>Date.now()?'account':'login'}`,location.href);
}
// Синтетический набор для проверки границы местных суток, не опубликованные сеансы.
const clockExamples = new URLSearchParams(location.search).get('dates')==='zones';
const reviewRows = clockExamples ? rows.map((row,i)=>{
  const [day,city,time,zone]=[
    ['20','Калининград','23:30','UTC+2'],['21','Владивосток','07:30','UTC+10'],
    ['21','Онлайн','00:30','UTC+3'],['27','Екатеринбург','16:00','UTC+5']
  ][i];
  return [day,city,time,zone,...row.slice(4)];
}) : rows;
function instant(row){
  return new Date(`2027-03-${row[0]}T${row[2]}:00+${row[3].slice(4).padStart(2,'0')}:00`);
}
function when(row){
  if(new URLSearchParams(location.search).get('format')==='online'){
    const date=instant(row);
    const local=new Intl.DateTimeFormat(english?'en-GB':'ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(date);
    return `${local}, ${tr('Москва')} (UTC+3)`;
  }
  return `${row[0]} ${tr('марта')} 2027, ${row[2]}, ${tr(row[1]==='Онлайн'?'Москва':row[1])} (${row[3]})`;
}
function translateMarkup(root) {
  if (!english) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, text = node.data.trim();
    if (text && Object.hasOwn(labels,text)) node.data = node.data.replace(text,labels[text]);
  }
  for (const node of root.querySelectorAll('[aria-label]')) node.ariaLabel = tr(node.ariaLabel);
}
function setLanguageLinks() {
  const current = new URL(location.href);
  if (!current.searchParams.has('lang')) {
    current.searchParams.set('lang','ru');
    location.replace(current);
  }
  document.documentElement.lang = english ? 'en' : 'ru';
  const link = document.getElementById('language');
  current.searchParams.set('lang',english ? 'ru' : 'en');
  link.href = current.href; link.lang = link.hreflang = english ? 'ru' : 'en';
  link.textContent = english ? 'Русский' : 'English';
}
Object.assign(labels, {
  'Не удалось проверить права':'Unable to verify access',
  'Разделы сайта':'Site navigation','Олег Лапин':'Oleg Lapin','Ведущий':'Speaker',
  'Разбор архивных планов':'Reviewing archive maps','Обсуждение находок':'Discussing the findings',
  'Условия участия уточняются':'Attendance terms not yet available','Не указано':'Not specified',
  'Этот email уже записан. Группа не оформлена.':'This email is already registered. No places were booked.',
  'Email уже записан':'Email already registered','Исправить email':'Correct an email',
  'На главную часть страницы':'Skip to main content','Калининград':'Kaliningrad','Владивосток':'Vladivostok','Москва':'Moscow',
  'Местные сутки':'Local dates','Основной набор':'Default events','Проверка часовых поясов':'Time zone examples','До начала, секунд':'Seconds until start',
  'Роль в примере':'Preview role','Участник':'Participant','Приглашённый':'Invitee','Заказчик без места':'Booker without a place',
  'Организатор':'Organiser','Администратор':'Administrator','Совмещённые роли':'Combined roles','Повторить попытку':'Try again',
  'Возврат подтверждён.':'Refund confirmed.','Возврат в процессе':'Refund in progress','Очный':'In person','Гибридный':'Hybrid',
  'Нет свободных мест':'No places available','Онлайн: без ограничения.':'Online: no limit.','Зал: 1 свободное место.':'Hall: 1 place available.'
});
const viewEnglish = {
  mailConfirmed:['Registration email','Registration confirmed. Each participant receives an email.'],
  mailMoved:['Event change','Participants and the booker are notified of a change to the date, time or venue.'],
  mailCancelled:['Cancellation email','A colleague cancelled their paid place. They and the booker are notified once. Other colleagues receive no message.'],
  mailRefund:['Payment refunded','The payer is notified of the refund outcome.'],
  placeRefunded:['Place refund confirmed','The cost of one place was returned to the payer by the original method. Other registrations are unchanged.'],
  heldMoved:['Reservation rescheduled','Moving later does not extend the reservation. Moving earlier limits it to the new start time.'],
  login:['Sign in to register','The booker needs a verified email address.'],
  signup:['Create an account','Enter the booker’s email. Colleagues need not verify their addresses to register.'],
  recover:['Recover access','Enter your account email.'], email:['Check your email','Open the verification link in the email to continue.'],
  resetMail:['Password recovery','Open the recovery link in the email to continue.'],
  resetForm:['New password','Enter a new password.'], restored:['Access restored','Your password has been changed.'],
  verified:['Email verified','Continue registering for the selected session.'],
  limited:['Too many attempts','Try signing in again later. No place has been reserved.'],
  held:['Places reserved','The booker can pay once for the group or withdraw the entire reservation.'],
  gateway:['Payment gateway','The live service opens the gateway. This preview does not create a payment.'],
  withdraw:['Withdraw the entire reservation?','The places will be released. You may not be able to book again.'],
  withdrawn:['Reservation withdrawn','The reservation for the entire group has been released.'],
  waiting:['Checking payment','The result is not yet known. Do not pay again.'],
  pendingAccount:['My events','Checking payment. Participation is not confirmed yet.'],
  refunding:['Refund in progress','The full payment is being returned to the payer by the original method. It has not been credited yet.'],
  refunded:['Payment refunded','The refund has been confirmed.'],restoredGroup:['Group restored','Payment confirmed. The whole group has places.'],
  paymentOK:['Payment confirmed','The whole group has places.'],expired:['Reservation expired','The places have been released. Availability will be checked again for a new reservation.'],
  manual:['Payment under review','Manual review is needed. A second payment is unavailable.'],
  account:['My events','Current registrations'],history:['History','No past events.'],
  participant:['My place','Confirmed attendance.'],stream:['Live stream','Preview for a confirmed participant. There is no external broadcast in this preview.'],
  owner:['My group','You booked the group but do not hold a place. No stream link is available.'],
  invited:['My invitation','Email verified. You can only access and cancel your own place.'],
  cancel:['Cancel my place?','Other places are unchanged. The price of this place goes back to the payer by the original payment method.'],
  cancelOther:['Cancel a colleague’s place?','Other places are unchanged. The price of this place goes back to the payer by the original payment method.'],
  cancelled:['Place cancelled','This place has been released. Other registrations are unchanged.'],
  noRefund:['Cancel my place?','Less than 24 hours remain. There is no refund.'],
  tooLate:['Cancellation unavailable','Less than 30 minutes remain. Your place is still confirmed.'],
  unpublished:['Event unpublished','The booker can still access reservation details.'],
  mailDelay:['Registration confirmed','Your registration is available in your account regardless of email delivery.'],
  moved:['Event rescheduled','Your registration remains valid. Cancellation deadlines use the new start time.'],
  staff:['Participants in my events','Riverside workshop'],admin:['Event participants','The administrator can access all events.'],
  combined:['My events','Your personal registrations and organiser section are both available.'],
  over:['Hall over capacity','Existing places are retained. No new hall places are available.'],
  denied:['Access denied','The participant list and file download are unavailable.'],
  unavailable:['Unable to verify access','Neither the list nor the prepared file is shown.'],
  exportPending:['Preparing CSV','All records matching the filters will be exported.'],
  exportReady:['File ready','Access is checked again before downloading.'],
  empty:['No participants found','No records match the filters.'],
  correction:['Correct an email','Cancel the place under the usual rules and register again. A new place is not guaranteed.'],
  fallback:['Event details','Открытая встреча о ручной печати: от эскиза до первого оттиска.']
};
