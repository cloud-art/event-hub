const records=document.querySelector('#records');
const freeCutoff=Date.parse('2027-03-20T10:00:00+03:00')-30*60000;
function booking(id,status,action='',detail=''){
  const [day,city,time,zone,title,venue]=rows.find(row=>row[7]===id);
  return `<article class="booking"><img src="press.svg" alt=""><div><time>${day} марта 2027 · ${time} <small>${zone}</small></time><h2><a href="event-edition.html?catalog=2#${id}">${title}</a></h2><p class="meta">${city}, ${venue} · ${id==='print-studio'?'Бесплатно':'125 ₽'}</p></div><div class="result"><span class="state">${status}</span>${detail}${action}</div></article>`;
}
let previous;
function memberLabel(m){
  const label=document.createElement('small');label.textContent=`${m.name} · ${m.email}`;return label.outerHTML;
}
function render(){
  const record=paidRecord.read(),id='print-studio-repeat';
  const historyView=location.hash==='#history';
  for(const link of document.querySelectorAll('.record-views a')){
    if(link.hash===(historyView?'#history':'#current'))link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  let free=false,freeHistory=[];
  try{
    free=sessionStorage.getItem('eh-prototype-list')==='yes';
    freeHistory=JSON.parse(sessionStorage.getItem('eh-free-cancellations')||'[]');
  }catch{}
  let content=!historyView&&free?booking('print-studio','Запись подтверждена',Date.now()<=freeCutoff?'<button class="btn outlined" id="cancel-free">Отменить запись</button>':'<small>До начала меньше 30 минут. Отмена недоступна.</small>'):'';
  if(!historyView && ['held','gateway','waiting','confirmed'].includes(record.state)){
    let action='';
    if(['held','gateway'].includes(record.state))action='<a class="btn accent" href="paid-edition.html">Продолжить оплату</a>';
    if(record.state==='confirmed')action=paidRecord.refund()===null?'<small>До начала меньше 30 минут. Отмена недоступна.</small>':'<button class="btn outlined" id="cancel-paid">Отменить запись</button>';
    if(record.members?.length>1 && record.state==='confirmed'){
      record.members.forEach((m,i)=>{
        if(!m.cancelled)content+=booking(id,paidRecord.labels.confirmed,action.replace('id="cancel-paid"',`data-cancel-member="${i}"`),memberLabel(m));
      });
    }else content+=booking(id,paidRecord.labels[record.state],action,record.members?.length>1?`<small>Участников: ${record.members.length} · Итого ${record.members.length*125} ₽</small>`:'');
  }
  if(historyView){
  for(const stamp of freeHistory)content+=booking('print-studio','Запись отменена','',`<small>Отменено: ${new Date(stamp).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} UTC+3</small>`);
  if(record.state==='expired')content+=booking(id,paidRecord.labels.expired);
  for(const c of record.cancellations||[]){
    if(c.unpaid){content+=booking(id,'Бронь отменена','','<small>Без оплаты</small>');continue;}
    const refund=!c.refundAt?'Без возврата':Date.now()<c.refundAt?'Возврат в процессе · 125 ₽':'Возвращено 125 ₽ · Демонстрационная операция';
    content+=booking(id,'Запись отменена','',`${c.email?memberLabel(c):''}<small>${refund}</small>`);
  }
  for(const deadline of record.expired||[])content+=booking(id,paidRecord.labels.expired,'',`<small>${new Date(deadline).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})} UTC+3</small>`);
  }
  if(!content)content=historyView?'<section class="empty"><h2>История пока пуста</h2></section>':'<section class="empty"><h2>Нет актуальных записей</h2><a class="btn accent" href="catalog-edition.html">Открыть каталог</a></section>';
  if(content===previous)return;
  previous=content;
  records.innerHTML=content;
}
records.onclick=e=>{
  const trigger=e.target.closest('#cancel-paid,#cancel-free,[data-cancel-member]');
  if(!trigger)return;
  const free=trigger.id==='cancel-free',dialog=document.querySelector('#cancel-dialog');
  const [day,city,time,,title]=rows.find(row=>row[7]===(free?'print-studio':'print-studio-repeat'));
  dialog.querySelector('strong').textContent=title;
  dialog.querySelector('strong+p').textContent=`${day} марта · ${time} · ${city}`;
  dialog.querySelector('small').hidden=free;
  function completed(){
    render();
    const notice=document.querySelector('#cancel-notice');
    notice.hidden=false;notice.querySelector('a').focus();
  }
  if(!free){
    const index=trigger.hasAttribute('data-cancel-member')?Number(trigger.dataset.cancelMember):undefined;
    if(index!==undefined)dialog.querySelector('strong+p').textContent+=` · ${paidRecord.read().members[index].email}`;
    openPaidCancellation(completed,index);return;
  }
  const terms=dialog.querySelector('[role=status]'),confirm=dialog.querySelector('[data-confirm]');
  function checkTime(){
    confirm.hidden=Date.now()>freeCutoff;
    terms.textContent=confirm.hidden?'До начала меньше 30 минут. Отмена недоступна.':'Место освободится сразу.';
    return !confirm.hidden;
  }
  checkTime();
  confirm.onclick=()=>{
    if(!checkTime())return;
    try{
      if(sessionStorage.getItem('eh-prototype-list')!=='yes'){dialog.close();render();return;}
      const history=JSON.parse(sessionStorage.getItem('eh-free-cancellations')||'[]');
      sessionStorage.setItem('eh-free-cancellations',JSON.stringify([Date.now(),...history]));
      sessionStorage.removeItem('eh-prototype-list');
    }catch{terms.textContent='Не удалось сохранить отмену в этой вкладке.';return;}
    dialog.close();completed();
  };
  dialog.showModal();
};
window.addEventListener('hashchange',()=>{
  const notice=document.querySelector('#cancel-notice'),fromNotice=notice.contains(document.activeElement);
  notice.hidden=true;render();
  if(fromNotice)document.querySelector('.record-views [aria-current]').focus();
});
render();window.addEventListener('pageshow',render);setInterval(render,500);
