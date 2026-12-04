// Снимок двух опубликованных событий infra/source/events.json и свойств из seed.php Битрикса.
const events=[
 {id:'print-studio',title:'Студия печатной графики',city:'Казань',day:'20',time:'10:00',zone:'UTC+3',topic:'Печать',venue:'Мастерская на набережной',speaker:'Анна Белова',intro:'Открытая встреча о ручной печати: от эскиза до первого оттиска.',program:['Знакомство с мастерской','Показ печатных техник']},
 {id:'city-archive',title:'Как читать городской архив',city:'Екатеринбург',day:'27',time:'16:00',zone:'UTC+5',topic:'История',venue:'Читальный зал',speaker:'Олег Лапин',intro:'Встреча о том, что планы и фотографии рассказывают об истории улиц.',program:['Разбор архивных планов','Обсуждение находок']}
];
const mode=document.body.className, name={poster:'Афиша',list:'Каталог',agenda:'Расписание'}[mode], key=`eh-prototype-${mode}${window.edition?'-edition':''}`;
let booked=false;try{booked=sessionStorage.getItem(key)==='yes'}catch{}
const filters={query:'',city:'',day:'',topic:'',places:false};
const remaining=e=>e===events[0]?(booked?'Свободных мест нет':'Осталось 1 место'):'Количество мест не указано';
const art=e=>`<div class="art a${e.day}" aria-hidden="true"><canvas width="840" height="360" data-art="${e.day}"></canvas><i>${e.topic} / ${e.day}.03</i></div>`;
function paint(){
 for(const c of document.querySelectorAll('canvas')){
  const g=c.getContext('2d'), print=c.dataset.art==='20';
  g.fillStyle=print?'#fa533d':'#c3d6ae';g.fillRect(0,0,840,360);
  g.strokeStyle=print?'#2a171c':'#28493d';g.lineWidth=print?5:3;
  for(let n=0;n<(print?76:38);n++){g.beginPath();for(let x=-10;x<865;x+=4){
   const y=print?n*6-65+65*Math.sin(x/110+n/24)+34*Math.cos(x/62-n/10):n*15-75+Math.round(x/120)*7+25*Math.sin(x/99+n/12);
   if(x===-10)g.moveTo(x,y);else g.lineTo(x,y)
  }g.stroke()}
  if(!print){g.lineWidth=9;for(let x=-100;x<900;x+=83){g.beginPath();g.moveTo(x,0);g.lineTo(x+170,360);g.stroke()}g.lineWidth=17;g.strokeStyle='#e5efd9';g.beginPath();g.moveTo(0,310);g.bezierCurveTo(300,420,340,-50,840,95);g.stroke()}
 }
}
document.body.insertAdjacentHTML('afterbegin',`<header><a class="brand" href="#catalog">EventHub</a><nav><a href="#catalog">${name}</a><a href="#account">Мои мероприятия</a></nav></header><main id="main"></main>`);
const main=document.querySelector('main');
function options(label,field,items){return `<label>${label}<select aria-label="${label}" name="${field}"><option value="">Все</option>${items.map(([v,t])=>`<option value="${v}" ${filters[field]===v?'selected':''}>${t}</option>`).join('')}</select></label>`}
function controls(){return `<form class="filters"><label>Поиск<input type="search" name="query" placeholder="Название события"></label>${options('Город','city',events.map(e=>[e.city,e.city]))}${mode==='agenda'?'':options('Дата','day',events.map(e=>[e.day,e.day+' марта']))}${options('Тема','topic',events.map(e=>[e.topic,e.topic]))}<label class="check"><input type="checkbox" name="places" ${filters.places?'checked':''}> Есть места</label><button type="reset">Сбросить</button></form>`}
function results(){const items=events.filter(e=>(!filters.city||filters.city===e.city)&&(!filters.day||filters.day===e.day)&&(!filters.topic||e.topic===filters.topic)&&(!filters.places||e===events[0]&&!booked)&&e.title.toLowerCase().includes(filters.query.trim().toLowerCase()));
 if(window.edition&&items.length){document.querySelector('#results').innerHTML=items.map(edition.entry).join('');return}
 document.querySelector('#results').innerHTML=items.map(e=>`<article>${mode==='poster'?art(e):''}<div class="entry">${mode==='agenda'?`<div class="clock">${e.time}<small>${e.zone}</small></div>`:''}<div class="subject"><small>${mode==='agenda'?e.day+' марта · ':''}${e.topic}</small><h2><a href="#event/${e.id}">${e.title}</a></h2>${mode==='poster'?`<p>${e.intro}</p>`:''}</div><div class="facts">${mode==='agenda'?'':`<strong>${e.day} марта · ${e.time}</strong>`}<span>${e.city}</span></div><div class="stock">${remaining(e)}</div></div></article>`).join('')||'<p role="status">Ничего не найдено. Измените условия поиска.</p>';paint()}
function catalog(){main.innerHTML=`<small>Март / 2027</small><h1>${name}</h1>${mode==='agenda'?`<div class="days" aria-label="Дни событий">${['',...events.map(e=>e.day)].map(d=>`<button data-day="${d}" aria-pressed="${d===filters.day}">${d?`${d} марта`:'Все даты'}</button>`).join('')}</div>`:''}<div class="layout">${controls()}<section id="results" aria-label="Мероприятия"></section></div>`;
 if(window.edition)edition.catalog();
 const f=main.querySelector('form');f.query.value=filters.query;f.oninput=()=>{Object.assign(filters,{city:f.city.value,query:f.query.value,topic:f.topic.value,places:f.places.checked});if(f.day)filters.day=f.day.value;results()};
 f.onsubmit=e=>e.preventDefault();f.onreset=e=>{e.preventDefault();Object.assign(filters,{query:'',city:'',day:'',topic:'',places:false});catalog();main.querySelector('input').focus()};
 for(const b of main.querySelectorAll('[data-day]'))b.onclick=()=>{filters.day=b.dataset.day;for(const x of main.querySelectorAll('[data-day]'))x.setAttribute('aria-pressed',String(x===b));results()};results()}
function route(){const [view,id]=location.hash.slice(1).split('/'),e=events.find(i=>i.id===id);
 if(view==='account'){
 const state=typeof paidRecord!=='undefined'?paidRecord.read().state:'start';
 const paidTitle='<h2><a href="event-edition.html?catalog=2#print-studio-repeat">Студия печатной графики: второй сеанс</a></h2><p>20 марта · 14:00 · Казань</p>';
 const history=typeof paidRecord==='undefined'?[]:paidRecord.read().cancellations||[];
 const paid=(!['start','cancelled'].includes(state)?`<section class="summary"><strong>${paidRecord.labels[state]}</strong>${paidTitle}<p>Очно · 125 ₽</p>${['held','gateway','waiting'].includes(state)?`<a href="paid-edition.html">${state==='waiting'?'Статус оплаты':'Продолжить оплату'}</a>`:''}${state==='confirmed'?'<button type="button" id="cancel-paid">Отменить запись</button>':''}</section>`:'')+history.map(c=>`<section class="summary"><strong>Запись отменена</strong>${paidTitle}<p role="status" data-refund="${Number(c.refundAt)||0}"></p></section>`).join('');
 main.innerHTML=`<small>Личный кабинет</small><h1>Мои мероприятия</h1>${booked?`<section class="summary"><strong>Запись подтверждена</strong><h2><a href="#event/print-studio">${events[0].title}</a></h2><p>20 марта · 10:00 · Казань</p><p>Очно · Мастерская на набережной</p></section><button id="restart">Сбросить демонстрационную запись</button>`:paid?'':'<p>Вы пока никуда не записаны.</p>'}${paid}<p><a href="${paid?'catalog-edition.html':'#catalog'}">К мероприятиям</a></p>`;
 const b=document.querySelector('#restart');if(b)b.onclick=()=>{save(false);route()}
 const cancel=main.querySelector('#cancel-paid');
 if(cancel)cancel.onclick=()=>openPaidCancellation(route);
 if(typeof paidRecord!=='undefined') updateRefunds();
 }
 else if(view==='register'&&e===events[0]&&!booked){main.innerHTML=`<a href="#event/${id}">← К мероприятию</a><h1>Подтвердить запись</h1><section class="summary"><h2>${e.title}</h2><p>${e.day} марта · ${e.time} (${e.zone}) · ${e.city}</p><p>Одно очное место · Бесплатно</p><p>Демонстрационная запись без отправки данных.</p><button class="action" id="confirm">Подтвердить участие</button></section>`;document.querySelector('#confirm').onclick=()=>{save(true);location.hash='account'}}
 else if(view==='event'&&e){main.innerHTML=`<a href="#catalog">← ${name}</a><div class="detail"><div><small>${e.topic} / ${e.city}</small><h1>${e.title}</h1><p>${e.intro}</p>${mode==='poster'?art(e):''}<h2>Программа</h2><ol>${e.program.map(p=>`<li>${p}</li>`).join('')}</ol><h2>Спикер</h2><p>${e.speaker}</p></div><aside><small>Когда и где</small><h2>${e.day} марта</h2><p>${e.time} (${e.zone}) · 2027</p><p>${e.venue}, ${e.city}</p><hr><p>${remaining(e)}</p>${e===events[0]?`<a class="action" href="${booked?'#account':'#register/'+id}">${booked?'Моя запись':'Записаться очно'}</a>`:''}</aside></div>`;paint()}
 else catalog();
 if(window.edition&&view==='event'&&e)edition.detail(e);
 const h=main.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});scrollTo(0,0)}
function save(v){booked=v;try{sessionStorage.setItem(key,v?'yes':'no')}catch{}}
window.addEventListener('hashchange',route);route();
if(typeof paidRecord!=='undefined') paidRecord.watch(()=>{if(location.hash==='#account')route();});
function updateRefunds(){
 for(const p of main.querySelectorAll('[data-refund]')){
   const at=Number(p.dataset.refund),text=!at?'Без возврата':Date.now()<at?'Возврат в процессе · 125 ₽':'Возвращено 125 ₽ · Демонстрационная операция';
   if(p.textContent!==text)p.textContent=text;
 }
 const cancel=main.querySelector('#cancel-paid');
 if(cancel && paidRecord.refund()===null){cancel.disabled=true;cancel.textContent='Отмена недоступна: до начала меньше 30 минут';}
}
if(typeof paidRecord!=='undefined')setInterval(()=>{if(location.hash==='#account')updateRefunds();},500);
