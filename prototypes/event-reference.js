const article = document.querySelector('#event');
const edition = article.dataset.edition === '2';
const row = rows.find(item => item[7] === (location.hash.slice(1) || (edition ? 'print-studio' : '')));
const selection=new URLSearchParams(location.search);
const resume=edition && selection.get('confirm')==='1';
if(resume){
  selection.delete('confirm');
  const clean=new URL(location.href);clean.search=selection.toString();history.replaceState(null,'',clean);
}
const catalog=selection.get('catalog')==='2'?'catalog-edition.html':'catalog-reference.html';
selection.delete('catalog');
for (const link of document.querySelectorAll('.to-catalog')) {
  link.href=catalog;
  link.hash=selection.toString();
}
if (!row) {
  article.innerHTML = '<h1>Мероприятие не найдено</h1>';
} else {
  const [day,city,time,zone,title,venue,label,id,image,theme=label] = row;
  const studio = theme === 'Печать';
  const intro = studio ? 'Открытая встреча о ручной печати: от эскиза до первого оттиска.' : 'Встреча о том, что планы и фотографии рассказывают об истории улиц.';
  const program = studio ? ['Знакомство с мастерской','Показ печатных техник'] : ['Разбор архивных планов','Обсуждение находок'];
  const terms = id === 'print-studio'
    ? '<div><b>Бесплатно</b><span>Очно · 1 место в демоверсии</span></div><a class="btn accent" href="list.html#register/print-studio">Записаться</a>'
    : edition && id==='print-studio-repeat' ? ''
    : image ? '<div><b>Условия участия уточняются</b><span>Стоимость и число свободных мест не указаны.</span></div>'
    : '<div><b>Демонстрационный сеанс</b><span>Запись на этот сеанс недоступна.</span></div>';
  document.title = `${title} | EventHub`;
  article.classList.toggle('print-edition',edition && studio);
  article.innerHTML = `<div class="event-lead"><div class="event-facts">
    ${edition ? `<h1>${title}</h1><p class="intro">${intro}</p>` : `<p class="theme">${theme}</p><h1>${title}</h1>`}
    <dl><div><dt>Когда</dt><dd>${day} марта 2027, ${time} <small>${zone}</small></dd></div>
    <div><dt>Где</dt><dd>${city}<span>${venue}</span></dd></div></dl>
    <div class="terms">${terms}</div></div>
    <img class="event-art" src="${studio?'press.svg':'plan.svg'}" alt=""></div>
    <div class="reading">${edition?'':`<section><h2>О встрече</h2><p>${intro}</p></section>`}
    <section><h2>Программа</h2><ol>${program.map(text=>`<li>${text}</li>`).join('')}</ol></section>
    <section><h2>${edition ? (studio?'Ведущая':'Ведущий') : 'Спикер'}</h2><p>${studio?'Анна Белова':'Олег Лапин'}</p></section></div>`;
  if(edition && id==='print-studio-repeat'){
    const box=article.querySelector('.terms');
    paidRecord.watch(state=>{
      const reserve=['start','expired','cancelled'].includes(state);
      const confirmed=state==='confirmed';
      box.innerHTML=`<div><b>125 ₽</b><span>${paidRecord.labels[state]||'Очно · Бронь на 15 минут'}</span></div>`;
      const action=document.createElement(reserve?'button':'a');
      action.className=`btn ${confirmed?'outlined':'accent'}`;
      const checkout='paid-edition.html'+location.search;
      if(reserve){
        action.textContent=state==='start'?'Забронировать место':'Забронировать снова';
        action.onclick=()=>{
          try{paidRecord.reserve();location.assign(checkout);}
          catch{box.querySelector('span').textContent='Не удалось сохранить бронь в этой вкладке.';}
        };
      }else{
        action.href=confirmed?'account-edition.html':checkout;
        action.textContent=confirmed?'Моя запись':state==='waiting'?'Статус оплаты':'Продолжить оплату';
      }
      box.append(action);
    });
  }
  if(edition && id==='print-studio'){
    window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
    const action=article.querySelector('.terms a');
    let signedIn=false,booked=false;
    try { signedIn=sessionStorage.getItem('eventhub-demo-guest-login')==='yes'; booked=sessionStorage.getItem('eh-prototype-list')==='yes'; } catch {}
    function showBooked(){
      article.querySelector('.terms').innerHTML='<div role="status"><b>Запись подтверждена</b><span>Очно · Бесплатно · Демонстрационная запись</span></div><a class="btn outlined" href="account-edition.html">Моя запись</a>';
    }
    if(booked) showBooked();
    else if(!signedIn) action.href=`guest-access.html${location.search}#login`;
    else {
      const dialog=document.querySelector('#participation');
      const trigger=document.createElement('button');
      trigger.className='btn accent';trigger.type='button';trigger.textContent='Записаться';trigger.setAttribute('aria-haspopup','dialog');
      action.replaceWith(trigger);
      dialog.querySelector('#confirm-event').textContent=title;
      dialog.querySelector('#confirm-when').textContent=`${day} марта 2027, ${time} ${zone}`;
      dialog.querySelector('#confirm-where').textContent=`${city}, ${venue}`;
      trigger.onclick=()=>dialog.showModal();
      dialog.querySelector('.dismiss').onclick=()=>dialog.close();
      dialog.addEventListener('close',()=>{(trigger.isConnected?trigger:article.querySelector('.terms a')).focus({preventScroll:true});});
      dialog.querySelector('.confirm').onclick=()=>{
        try{sessionStorage.setItem('eh-prototype-list','yes');}
        catch{dialog.querySelector('[role=alert]').hidden=false;return;}
        showBooked();dialog.close();
      };
      if(resume) dialog.showModal();
    }
  }
}
