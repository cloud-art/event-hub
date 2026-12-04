const el=id=>document.getElementById(id);
const allowed=()=>paidRecord.viewer==='organizer@example.test'&&sessionStorage.getItem('eventhub-demo-guest-login')==='yes';
const assigned=['print-studio-repeat','print-studio'].map(id=>rows.find(row=>row[7]===id));
for(const row of assigned)el('meeting').add(new Option(row[4],row[7]));
const sample=document.createElement('optgroup');sample.label='Пример для проверки списка';
sample.append(new Option('Студия печатной графики · 136 записей','sample'));el('meeting').append(sample);
const date=stamp=>stamp?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit'}).format(stamp):'';
const pageSize=100;
let limit=pageSize,shown=[],signature,url,job;
function showPage(){
  const end=Math.min(limit,shown.length),tbody=document.querySelector('tbody');
  for(const p of shown.slice(tbody.rows.length,end)){
    const tr=tbody.insertRow();for(const value of p)tr.insertCell().textContent=value||'—';
  }
  const cancelled=el('cancelled').checked?`, из них отменённых: ${shown.filter(p=>p[2]==='Запись отменена').length}`:'';
  el('result').textContent=shown.length?`Показано ${end} из ${shown.length}${cancelled}`:el('query').value.trim()?'Никого не найдено.':'Участников нет.';
  el('more').hidden=end>=shown.length;
}
el('more').onclick=()=>{limit+=pageSize;showPage();};
function clearExport(){
  clearTimeout(job);if(url)URL.revokeObjectURL(url);url=null;
  el('export').textContent='Подготовить CSV';el('feedback').textContent='';
}
function render(){
  if(!allowed()){
    el('signin').hidden=false;el('roster').hidden=true;shown=[];signature=null;clearExport();
    document.querySelector('tbody').replaceChildren();return;
  }
  el('signin').hidden=true;el('roster').hidden=false;
  const preview=el('meeting').value==='sample';
  const event=preview?assigned[0]:assigned.find(row=>row[7]===el('meeting').value),list=[];
  if(!event)return;
  const [day,city,time,zone,,venue,,id]=event;
  const add=(name,email,status,stamp)=>list.push([name==='Вы'?'Демоучастник':name,email,status,date(stamp)]);
  const r=paidRecord.read();
  if(preview){
    for(let i=1;i<=136;i++)add(`Участник ${i}`,`person${i}@example.test`,i%20===0?'Запись отменена':'Запись подтверждена',Date.UTC(2027,2,15));
  }else if(id==='print-studio-repeat'){
    const active=['confirmed','waiting','held','gateway'].includes(r.state);
    if(active)for(const m of r.members||[{name:'Демоучастник',email:'guest@example.test'}]){
      if(!m.cancelled)add(m.name,m.email,paidRecord.labels[r.state],r.deadline?r.deadline-900000:null);
    }
    for(const c of r.cancellations||[])if(!c.unpaid)add(c.name||'Демоучастник',c.email||'guest@example.test','Запись отменена',c.registeredAt);
  }else{
    if(sessionStorage.getItem('eh-prototype-list')==='yes')add('Демоучастник','guest@example.test','Запись подтверждена',Number(sessionStorage.getItem('eh-free-registered-at')));
    for(const c of JSON.parse(sessionStorage.getItem('eh-free-cancellations')||'[]'))add('Демоучастник','guest@example.test','Запись отменена',c.registeredAt);
  }
  const occupied=list.filter(p=>p[2]!=='Запись отменена').length;
  const query=el('query').value.trim().toLowerCase();
  shown=list.filter(([name,email,status])=>(el('cancelled').checked||status!=='Запись отменена')&&[name,email].some(s=>s.toLowerCase().includes(query)));
  const next=JSON.stringify([el('meeting').value,query,el('cancelled').checked,shown,occupied]);if(signature===next)return;
  signature=next;clearExport();
  el('when').textContent=`${day} марта 2027 · ${time} ${zone}`;el('where').textContent=`${city}, ${venue}`;
  el('occupied').textContent=`Занято мест: ${occupied}`;
  el('export').disabled=!shown.length;
  const tbody=document.querySelector('tbody');tbody.replaceChildren();document.querySelector('table').hidden=!shown.length;
  showPage();
}
el('query').oninput=el('cancelled').onchange=()=>{limit=pageSize;signature=null;render();};
el('meeting').onchange=()=>{el('query').value='';el('cancelled').checked=false;limit=pageSize;render();};
el('export').onclick=()=>{
  render();if(!allowed()||!shown.length)return;
  if(url){const a=document.createElement('a');a.href=url;a.download=`${el('meeting').value}-participants.csv`;a.click();return;}
  el('feedback').textContent='Готовим файл…';el('export').disabled=true;
  const current=signature;
  job=setTimeout(()=>{
    render();if(!allowed()||current!==signature)return;
    const csv=[['Имя','E-mail','Статус','Дата записи'],...shown].map(row=>row.map(v=>{
      const safe=/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
      return '"'+safe.replaceAll('"','""')+'"';
    }).join(';')).join('\r\n');
    url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    el('feedback').textContent='Файл готов.';el('export').disabled=false;el('export').textContent='Скачать CSV';
  },350);
};
render();window.addEventListener('pageshow',render);setInterval(render,1000);
