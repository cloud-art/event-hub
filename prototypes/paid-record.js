// Состояние одного платного сеанса в пределах вкладки прототипа.
const paidRecord = {
  read() {
    let record;
    try { record=JSON.parse(sessionStorage.getItem('eventhub-paid-edition-1')); } catch {}
    if (!record) return {state:'start'};
    if (['held','gateway'].includes(record.state) && Date.now()>record.deadline) return {...record,state:'expired'};
    if (record.state==='waiting' && Date.now()>=record.noticeAt) return {...record,state:'confirmed'};
    return record;
  },
  save(record) { sessionStorage.setItem('eventhub-paid-edition-1',JSON.stringify(record)); },
  refund(now=Date.now()) {
    const remaining=Date.parse('2027-03-20T14:00:00+03:00')-now;
    return remaining<1800000?null:remaining>=86400000?125:0;
  },
  reserve() {
    const record=this.read();
    if (['start','expired','cancelled'].includes(record.state)) this.save({state:'held',deadline:Date.now()+900000,cancellations:record.cancellations,
      expired:record.state==='expired'?[record.deadline,...(record.expired||[])]:record.expired});
  },
  labels:{
    held:'Место забронировано',gateway:'Место забронировано',waiting:'Ожидаем подтверждения оплаты',
    confirmed:'Запись подтверждена',expired:'Срок брони истёк',cancelled:'Запись отменена'
  },
  watch(update) {
    let previous;
    const check=()=>{
      const {state}=this.read();
      if(state!==previous){previous=state;update(state);}
    };
    check();window.addEventListener('pageshow',check);setInterval(check,500);
  }
};
function openPaidCancellation(onComplete){
  const dialog=document.querySelector('#cancel-dialog');
  let refund=paidRecord.refund();
  const terms=dialog.querySelector('[role=status]'),confirm=dialog.querySelector('[data-confirm]');
  function showTerms(){
    terms.textContent=refund===null?'До начала меньше 30 минут. Отмена недоступна.':refund?'Место освободится сразу. Возврат: 125 ₽ тем же способом оплаты.':'Место освободится сразу. До начала меньше 24 часов: 125 ₽ не возвращаются.';
    confirm.hidden=refund===null;
  }
  showTerms();
  confirm.onclick=()=>{
    const now=Date.now(),current=paidRecord.refund(now),record=paidRecord.read();
    if(current!==refund||current===null){refund=current;showTerms();return;}
    if(record.state==='confirmed'){
      try{paidRecord.save({...record,state:'cancelled',cancellations:[{refundAt:refund?now+8000:0},...(record.cancellations||[])]});}
      catch{terms.textContent='Не удалось сохранить отмену в этой вкладке.';return;}
    }
    dialog.close();onComplete();
  };
  dialog.showModal();
}
