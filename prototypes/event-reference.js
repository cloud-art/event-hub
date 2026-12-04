const article = document.querySelector('#event');
const edition = article.dataset.edition === '2';
if(edition)window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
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
  if(edition && !paidRecord.owner && ['print-studio','print-studio-repeat'].includes(id)){
    const box=article.querySelector('.terms');
    box.innerHTML=`<div><b>${id==='print-studio'?'Бесплатно':'125 ₽'}</b><span>Очно</span></div><a class="btn outlined" href="account-edition.html">Мои мероприятия</a>`;
  }else if(edition && id==='print-studio-repeat'){
    const box=article.querySelector('.terms');
    const dialog=document.querySelector('#participation'),form=dialog.querySelector('#party');
    const peers=form.querySelector('#colleagues'),add=form.querySelector('#add-colleague');
    function total(){
      const count=1+peers.childElementCount;
      form.querySelector('#party-total').textContent=`Итого: ${count} × 125 ₽ = ${count*125} ₽`;
      add.disabled=count>=10;
    }
    dialog.querySelector('.dismiss').onclick=()=>dialog.close();
    function addPeer(member){
      const fields=document.createElement('fieldset');
      fields.innerHTML='<legend>Коллега</legend><label>Имя<input required name="name" maxlength="100"></label><label>Email<input required type="email" name="email" maxlength="254"></label><button type="button" class="btn ghost">Убрать коллегу</button>';
      fields.querySelector('button').onclick=()=>{fields.remove();total();add.focus();};
      if(member){fields.querySelector('[name=name]').value=member.name;fields.querySelector('[name=email]').value=member.email;}
      peers.append(fields);total();if(!member)fields.querySelector('input').focus();
    };
    add.onclick=()=>addPeer();
    form.oninput=e=>{if(e.target.setCustomValidity)e.target.setCustomValidity('');};
    form.onsubmit=e=>{
      e.preventDefault();
      const members=[{name:'Вы',email:'guest@example.test'}];
      for(const field of peers.children){
        const name=field.querySelector('[name=name]'),email=field.querySelector('[name=email]');
        if(!name.value.trim()){name.setCustomValidity('Укажите имя коллеги');name.reportValidity();return;}
        if(members.some(m=>m.email.toLowerCase()===email.value.trim().toLowerCase())){
          email.setCustomValidity('Этот участник уже в записи');email.reportValidity();return;
        }
        members.push({name:name.value.trim(),email:email.value.trim()});
      }
      try{
        if(!paidRecord.reserve(members)){
          const alert=dialog.querySelector('[role=alert]');alert.textContent='Новая бронь недоступна.';alert.hidden=false;return;
        }
        location.assign('paid-edition.html'+location.search);
      }
      catch{dialog.querySelector('[role=alert]').hidden=false;}
    };
    paidRecord.watch(state=>{
      const reserve=['start','expired','cancelled'].includes(state);
      const confirmed=state==='confirmed';
      box.innerHTML=`<div><b>125 ₽</b><span>${paidRecord.labels[state]||'Очно · Бронь на 15 минут'}</span></div>`;
      const action=document.createElement(reserve?'button':'a');
      action.className=`btn ${confirmed?'outlined':'accent'}`;
      const checkout='paid-edition.html'+location.search;
      if(reserve){
        if(!paidRecord.bookingOpen()){box.querySelector('span').textContent='Бронирование закрыто за 15 минут до начала.';return;}
        action.textContent=state==='start'?'Записаться':'Забронировать снова';
        action.onclick=()=>{
          if(!paidRecord.bookingOpen()){action.disabled=true;box.querySelector('span').textContent='Бронирование закрыто.';return;}
          dialog.querySelector('h2').textContent='Участники записи';
          dialog.querySelector('h3').textContent=title;
          dialog.querySelector('#confirm-when').textContent=`${day} марта · ${time} ${zone} · ${city}`;
          dialog.querySelector('.confirm-terms').hidden=true;dialog.querySelector('.confirm').hidden=true;
          dialog.querySelector('[role=alert]').hidden=true;
          form.hidden=false;peers.replaceChildren();
          if(state==='expired'||paidRecord.read().withdrawn)for(const m of paidRecord.read().members?.slice(1)||[])addPeer(m);
          total();dialog.showModal();
        };
      }else{
        action.href=confirmed?'account-edition.html':checkout;
        action.textContent=confirmed?'Моя запись':state==='waiting'?'Статус оплаты':'Продолжить оплату';
      }
      box.append(action);
      if(resume && reserve && !dialog.open)action.click();
    });
  }
  if(edition && paidRecord.owner && id==='print-studio'){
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
        try{sessionStorage.setItem('eh-free-registered-at',String(Date.now()));sessionStorage.setItem('eh-prototype-list','yes');}
        catch{dialog.querySelector('[role=alert]').hidden=false;return;}
        showBooked();dialog.close();
      };
      if(resume) dialog.showModal();
    }
  }
}
