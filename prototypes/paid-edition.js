// Изолированный платёжный стенд: один участник, цена места 125 ₽.
if(location.search) document.querySelector('main nav a').search=location.search;
let payment=paidRecord.read();
const heading=document.querySelector('#heading'), body=document.querySelector('#body');
const amount='<div class="amount"><span>1 место</span><b>125 ₽</b></div>';
const timer='<p>До окончания брони: <b class="timer"></b></p>';
function save(){
  try {paidRecord.save(payment);return true;}
  catch {heading.textContent='Не удалось сохранить бронь';body.textContent='Для оплаты в демоверсии необходимо хранилище вкладки.';return false;}
}
function button(action,text,style='accent'){return `<button type="button" class="btn ${style}" data-action="${action}">${text}</button>`;}
function render(focus=false){
  const state=payment?.state||'start';
  let title,content;
  switch(state){
    case 'start':
      title='Платная запись';
      content=`${amount}<p>Место ещё не забронировано. После оформления брони у вас будет 15 минут на оплату.</p>${button('reserve','Забронировать место')}`;break;
    case 'held':
      title='Место забронировано';
      content=`${amount}${timer}<p>Участие будет подтверждено после оплаты.</p>${button('gateway','Перейти к оплате')}`;break;
    case 'gateway':
      title='Демонстрационный шлюз';
      content=`${amount}${timer}${button('pay','Оплатить 125 ₽')}${button('back','Вернуться без оплаты','ghost')}`;break;
    case 'waiting':
      title='Ожидаем подтверждения оплаты';
      content=`${amount}<p>Результат платежа уточняется. Повторно платить не нужно.</p>`;break;
    case 'confirmed':
      title='Запись подтверждена';
      content=`${amount}<p>Демонстрационная оплата подтверждена. Место за вами.</p><a class="btn outlined" href="account-edition.html">Моя запись</a>`;break;
    case 'cancelled':
      title='Запись отменена';
      content='<p>Место освобождено.</p><a class="btn outlined" href="account-edition.html">Моя запись</a>';break;
    case 'expired':
      title='Срок брони истёк';
      content=`<p>Вы не оплатили место в демоверсии. Бронь снята.</p>${button('reserve','Забронировать снова')}`;break;
    default: payment=null;return render(focus);
  }
  heading.textContent=title;document.title=`${title} | EventHub`;body.innerHTML=content;
  if(focus) heading.focus({preventScroll:true});
  refresh();
}
function refresh(){
  const current=paidRecord.read();
  if(current.state!==payment?.state){payment=current;render(true);return;}
  const now=Date.now();
  if(['held','gateway'].includes(payment.state)){
    const remaining=Math.max(0,Math.ceil((payment.deadline-now)/1000));
    const field=body.querySelector('.timer');
    if(field)field.textContent=`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`;
  }
}
body.addEventListener('click',e=>{
  const action=e.target.closest('button')?.dataset.action;
  refresh();
  if(action==='reserve' && ['start','expired'].includes(payment.state)){
    try {paidRecord.reserve();payment=paidRecord.read();render(true);}
    catch {heading.textContent='Не удалось сохранить бронь';}
    return;
  }
  else if(action==='gateway' && payment?.state==='held')payment.state='gateway';
  else if(action==='back' && payment?.state==='gateway')payment.state='held';
  else if(action==='pay' && payment?.state==='gateway'){
    payment.state='waiting';payment.noticeAt=Date.now()+8000;
  }else return;
  if(save())render(true);
});
render();setInterval(refresh,500);
