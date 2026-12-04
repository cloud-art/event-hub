window.addEventListener('pageshow',()=>{if(!paidRecord.owner)location.replace('account-edition.html');});
if(!paidRecord.owner)location.replace('account-edition.html');
else {
if(location.search) document.querySelector('main nav a').search=location.search;
let payment=paidRecord.read();
const heading=document.querySelector('#heading'), body=document.querySelector('#body');
const timer='<p>До окончания брони: <b class="timer"></b></p>';
function save(){
  try {paidRecord.save(payment);return true;}
  catch {heading.textContent='Не удалось сохранить бронь';body.textContent='Для оплаты в демоверсии необходимо хранилище вкладки.';return false;}
}
function button(action,text,style='accent'){return `<button type="button" class="btn ${style}" data-action="${action}">${text}</button>`;}
function render(focus=false){
  const state=payment?.state||'start';
  const count=payment?.members?.length||1;
  const amount=`<div class="amount"><span>${count===1?'1 место':`Участников: ${count}`}</span><b>${count*125} ₽</b></div>`;
  let title,content;
  switch(state){
    case 'start':
      title='Платная запись';
      content=`${amount}<p>Место ещё не забронировано. После оформления брони у вас будет 15 минут на оплату.</p>${button('reserve','Забронировать место')}`;break;
    case 'held':
      title='Место забронировано';
      content=`${amount}${timer}<p>Участие будет подтверждено после оплаты.</p>${button('gateway','Перейти к оплате')}${button('withdraw',count>1?'Отменить бронь группы':'Отменить бронь','ghost')}`;break;
    case 'gateway':
      title='Демонстрационный шлюз';
      content=`${amount}${timer}${button('pay',`Оплатить ${count*125} ₽`)}${button('back','Вернуться без оплаты','ghost')}`;break;
    case 'waiting':
      title='Ожидаем подтверждения оплаты';
      content=`${amount}<p>Результат платежа уточняется. Повторно платить не нужно.</p>`;break;
    case 'confirmed':
      title='Запись подтверждена';
      content=`${amount}<p>Демонстрационная оплата подтверждена. Место за вами.</p><a class="btn outlined" href="account-edition.html">Моя запись</a>`;break;
    case 'cancelled':
      title=payment.withdrawn?'Бронь отменена':'Запись отменена';
      content=payment.withdrawn?`<p>Места освобождены. Деньги не списаны.</p>${button('reserve','Забронировать снова')}`:'<p>Место освобождено.</p><a class="btn outlined" href="account-edition.html">Моя запись</a>';break;
    case 'expired':
      title='Срок брони истёк';
      content=`<p>Вы не оплатили место в демоверсии. Бронь снята.</p>${button('reserve','Забронировать снова')}`;break;
    default: payment=null;return render(focus);
  }
  heading.textContent=title;document.title=`${title} | EventHub`;body.innerHTML=content;
  if(['held','gateway'].includes(state)&&payment.members?.length){
    const list=document.createElement('ul');
    for(const member of payment.members){const li=document.createElement('li');li.textContent=`${member.name} · ${member.email}`;list.append(li);}
    body.prepend(list);
  }
  if(focus) heading.focus({preventScroll:true});
  refresh();
}
function refresh(){
  const current=paidRecord.read();
  if(current.state!==payment?.state){payment=current;render(true);return;}
  const now=Date.now();
  const reserve=body.querySelector('[data-action=reserve]');
  if(reserve&&!paidRecord.bookingOpen(now)){reserve.disabled=true;reserve.textContent='Бронирование закрыто';}
  if(['held','gateway'].includes(payment.state)){
    const remaining=Math.max(0,Math.ceil((payment.deadline-now)/1000));
    const field=body.querySelector('.timer');
    if(field)field.textContent=`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`;
  }
}
body.addEventListener('click',e=>{
  const action=e.target.closest('button')?.dataset.action;
  refresh();
  if(action==='reserve' && paidRecord.bookingOpen() && ['start','expired','cancelled'].includes(payment.state)){
    const target=new URL(document.querySelector('main nav a').href);target.searchParams.set('confirm','1');location.assign(target);
    return;
  }
  else if(action==='withdraw' && payment.state==='held'){
    document.querySelector('#withdraw').showModal();return;
  }
  else if(action==='gateway' && payment?.state==='held')payment.state='gateway';
  else if(action==='back' && payment?.state==='gateway')payment.state='held';
  else if(action==='pay' && payment?.state==='gateway'){
    payment.state='waiting';payment.noticeAt=Date.now()+8000;
  }else return;
  if(save())render(true);
});
document.querySelector('#release').onclick=()=>{
  const current=paidRecord.read();
  document.querySelector('#withdraw').close();
  if(current.state!=='held'){payment=current;render(true);return;}
  payment={...current,state:'cancelled',withdrawn:true,cancellations:[{unpaid:true},...(current.cancellations||[])]};
  if(save())render(true);
};
render();setInterval(refresh,500);
}
