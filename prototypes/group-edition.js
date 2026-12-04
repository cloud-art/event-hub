// Отдельный сценарий заказчика: группа не меняет записи индивидуального прототипа.
const storage='eh-group-edition-1', people=document.querySelector('#people'), form=document.querySelector('#participants');
const orders=document.querySelector('#orders'), error=document.querySelector('#error'), dialog=document.querySelector('dialog');
let groups=JSON.parse(sessionStorage.getItem(storage)||'[]'), previous='';
function persist(next){
  try{sessionStorage.setItem(storage,JSON.stringify(next));groups=next;error.textContent='';return true;}
  catch{error.textContent='Не удалось сохранить запись в этой вкладке.';return false;}
}
function state(g){
  if(g.state==='held' && Date.now()>g.deadline)return 'expired';
  if(g.state==='waiting' && Date.now()>=g.notice)return 'confirmed';
  return g.state;
}
function updateForm(){
  const count=people.children.length;
  document.querySelector('#total').textContent=`${count} × 125 ₽ = ${count*125} ₽`;
  document.querySelector('#add').disabled=count>=10;
  [...people.children].forEach((row,i)=>{
    row.querySelector('legend').textContent=`Участник ${i+1}`;
    row.querySelector('button').hidden=count===1;
  });
}
function add(self=false){
  const row=document.createElement('fieldset');
  row.innerHTML='<legend></legend><label>Имя<input name="name" required maxlength="100"></label><label>Email<input type="email" name="email" required maxlength="254"></label><button class="btn ghost" type="button">Убрать участника</button>';
  if(self){row.querySelector('[name=name]').value='Демоучастник';row.querySelector('[name=email]').value='guest@example.test';}
  row.querySelector('button').onclick=()=>{row.remove();updateForm();};
  people.append(row);updateForm();
  if(!self)row.querySelector('input').focus();
}
document.querySelector('#add').onclick=()=>add();
add(true);add();document.activeElement.blur();
form.onsubmit=e=>{
  e.preventDefault();
  const members=[...people.children].map(row=>({name:row.querySelector('[name=name]').value.trim(),email:row.querySelector('[name=email]').value.trim()}));
  const active=groups.filter(g=>['held','waiting','confirmed'].includes(state(g))).flatMap(g=>g.members.filter(m=>!m.cancelled));
  const emails=new Set(active.map(m=>m.email.toLowerCase()));
  for(const m of members){
    if(!m.name){error.textContent='Укажите имя каждого участника.';return;}
    if(emails.has(m.email.toLowerCase())){error.textContent='Email повторяется в составе или уже занят на этом сеансе. Группа не забронирована.';return;}
    emails.add(m.email.toLowerCase());
  }
  if(active.length+members.length>10){error.textContent='Можно оформить до 10 действующих мест суммарно. Группа не забронирована.';return;}
  if(Date.now()>=Date.parse('2027-03-20T14:00:00+03:00')-900000){error.textContent='Бронирование закрыто.';return;}
  if(persist([...groups,{members,deadline:Date.now()+900000,state:'held'}])){
    people.replaceChildren();add(true);render();document.querySelector('#groups').focus();
  }
};
function render(){
  const signature=JSON.stringify(groups.map(g=>[state(g),g.members.map(m=>[m.cancelled||false,Boolean(m.refundAt && Date.now()>=m.refundAt)])]));
  if(signature===previous)return;
  previous=signature;orders.replaceChildren();
  if(!groups.length){orders.textContent='Групповых записей пока нет.';return;}
  groups.forEach((g,index)=>{
    const status=state(g),article=document.createElement('article');
    article.innerHTML='<h3></h3><p></p><ul></ul>';
    article.querySelector('h3').textContent=`Группа ${index+1} · ${g.members.length*125} ₽`;
    article.querySelector('p').textContent=({held:`Бронь до ${new Date(g.deadline).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})} UTC+3`,expired:'Срок брони истёк',cancelled:'Бронь отменена',waiting:'Проверяем оплату',confirmed:g.members.every(m=>m.cancelled)?'Все записи отменены':'Оплачено'})[status];
    function button(parent,text,style,fn){
      const b=document.createElement('button');b.type='button';b.className=`btn ${style}`;b.textContent=text;b.onclick=fn;parent.append(' ',b);
    }
    g.members.forEach((m,i)=>{
      const li=document.createElement('li');li.textContent=`${m.name} · ${m.email}`;
      if(m.cancelled)li.append(` · Запись отменена · ${!m.refundAt?'Без возврата':Date.now()>=m.refundAt?'Возвращено 125 ₽':'Возврат в процессе: 125 ₽'}`);
      else if(status==='confirmed')button(li,'Отменить участие','outlined',()=>cancel(index,i));
      article.querySelector('ul').append(li);
    });
    if(status==='held'){
      button(article,`Оплатить ${g.members.length*125} ₽`,'accent',()=>{
        if(state(g)!=='held'){render();return;}
        const next=structuredClone(groups);Object.assign(next[index],{state:'waiting',notice:Date.now()+8000});persist(next);render();
      });
      button(article,'Отменить бронь группы','ghost',()=>cancel(index));
    }
    orders.prepend(article);
  });
}
function cancel(index,i){
  const g=groups[index],whole=i===undefined;
  const subject=document.querySelector('#subject'),terms=document.querySelector('#terms'),confirm=dialog.querySelector('[data-confirm]');
  subject.textContent=whole?`Группа ${index+1}`:`${g.members[i].name} · ${g.members[i].email}`;
  let refund=paidRecord.refund();
  function describe(){
    confirm.hidden=!whole && refund===null;
    terms.textContent=whole?'Все места освободятся. При новой записи они могут быть заняты.':refund===null?'До начала меньше 30 минут. Отмена недоступна.':`Отменяется только выбранное участие. ${refund?'Плательщику вернутся 125 ₽.':'Возврата не будет.'}`;
  }
  describe();confirm.onclick=()=>{
    const current=paidRecord.refund();
    if(!whole && (current!==refund||current===null)){refund=current;describe();return;}
    if(state(g)===(whole?'held':'confirmed')){
      const next=structuredClone(groups);
      if(whole)next[index].state='cancelled';
      else Object.assign(next[index].members[i],{cancelled:true,refundAt:refund?Date.now()+8000:0});
      if(!persist(next))return;
    }
    dialog.close();render();document.querySelector('#groups').focus();
  };
  dialog.showModal();
}
render();setInterval(render,500);
