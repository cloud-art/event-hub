const form = document.querySelector('form');
const moreFilters = document.querySelector('#more-filters');
moreFilters?.addEventListener('click',()=>moreFilters.setAttribute('aria-expanded',String(moreFilters.getAttribute('aria-expanded')!=='true')));
const posters = document.querySelector('.posters');
const slides = [...posters.querySelectorAll('.poster-banner')];
// Копии нужны только по краям ленты; в клавиатурной навигации остаются оригиналы.
function copies(){return slides.map(el=>{
  const copy=el.cloneNode(true);
  copy.tabIndex=-1;
  copy.setAttribute('aria-hidden','true');
  return copy;
});}
posters.prepend(...copies());
posters.append(...copies());
const track=[...posters.children];
function center(i){return track[i].offsetLeft+(track[i].offsetWidth-posters.clientWidth)/2;}
function nearest(left){return track.reduce((best,_,i)=>Math.abs(center(i)-left)<Math.abs(center(best)-left)?i:best,0);}
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let drag, suppressClick = false;
function showPoster(i) {
  posters.scrollTo({left:center(i),behavior:reducedMotion.matches?'instant':'smooth'});
}
posters.scrollTo({left:center(slides.length),behavior:'instant'});
posters.addEventListener('scrollend',()=>{
  if(drag)return;
  const i=nearest(posters.scrollLeft), original=slides.length+i%slides.length;
  if(i!==original)posters.scrollTo({left:center(original),behavior:'instant'});
});
setInterval(()=>{
  if(document.hidden || reducedMotion.matches || drag || posters.matches(':hover,:focus-within')) return;
  showPoster(Math.min(track.length-1,nearest(posters.scrollLeft)+1));
},6000);
posters.addEventListener('dragstart',e=>e.preventDefault());
posters.addEventListener('pointerdown',e=>{
  suppressClick=false;
  if(e.pointerType==='mouse' && e.button===0) drag={id:e.pointerId,x:e.clientX,left:posters.scrollLeft};
});
window.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId) return;
  const delta=e.clientX-drag.x;
  if(!suppressClick && Math.abs(delta)<5) return;
  suppressClick=true;
  posters.classList.add('dragging');
  posters.setPointerCapture(e.pointerId);
  posters.scrollLeft=drag.left-delta;
});
function endDrag(e){
  if(drag?.id!==e.pointerId) return;
  const delta=drag.x-e.clientX, start=nearest(drag.left);
  drag=null;
  posters.classList.remove('dragging');
  if(suppressClick) showPoster(Math.max(0,Math.min(track.length-1,start+(Math.abs(delta)>40?Math.sign(delta):0))));
}
window.addEventListener('pointerup',endDrag);
window.addEventListener('pointercancel',endDrag);
posters.addEventListener('click',e=>{if(suppressClick && e.detail){e.preventDefault();suppressClick=false;}},true);
const picker = document.querySelector('.picker');
const eventDays = new Set(rows.map(([day]) => day));
const human = (iso,options) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU',options);
let mode = 'dates', anchor = '', viewed = '2027-03';
function setMode(value) {
  mode = value;
  for (const button of picker.querySelectorAll('[data-mode]')) {
    const active = value === button.dataset.mode;
    button.setAttribute('aria-pressed',String(active));
    picker.querySelector(`#${button.dataset.mode}-pane`).hidden = !active;
  }
}
function calendar() {
  const start = new Date(`${viewed}-01T12:00:00`);
  const offset = (start.getDay()+6)%7;
  const length = new Date(start.getFullYear(),start.getMonth()+1,0).getDate();
  const y=start.getFullYear(), decade=y-y%10;
  picker.querySelector('#page-month').textContent = mode==='month'?y:mode==='year'?`${decade} – ${decade+10}`:human(viewed+'-01',{month:'long',year:'numeric'});
  if(mode!=='dates'){
    const pane=picker.querySelector(`#${mode}-pane`);
    pane.innerHTML=Array.from({length:12},(_,i)=>{
      const value=mode==='month'?`${y}-${String(i+1).padStart(2,'0')}`:String(decade-1+i);
      const label=mode==='month'?human(value+'-01',{month:'long'}):value;
      return `<button type="button" data-period="${value}" aria-pressed="${form.elements.day.value===value}">${label}</button>`;
    }).join('');
    return;
  }
  const grid = picker.querySelector('#days');
  if(grid.dataset.month !== viewed){
    grid.dataset.month = viewed;
    grid.innerHTML = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=>`<small>${d}</small>`).join('')+
      '<span></span>'.repeat(offset)+Array.from({length},(_,i)=>{
        const iso = `${viewed}-${String(i+1).padStart(2,'0')}`;
        return `<button type="button" data-day="${iso}" class="${viewed==='2027-03' && eventDays.has(String(i+1))?'available':''}" aria-label="${human(iso,{day:'numeric',month:'long'})}">${i+1}</button>`;
      }).join('');
  }
  const [a,b] = (anchor || form.elements.day.value).split('/');
  for(const btn of grid.querySelectorAll('button')){
    btn.setAttribute('aria-pressed',String(btn.dataset.day===a || btn.dataset.day===b));
    btn.classList.toggle('inside',btn.dataset.day>a && btn.dataset.day<b);
  }
}
picker.addEventListener('toggle',()=>{
  if(!picker.open && anchor){form.elements.day.value=anchor;anchor='';update();}
});
picker.addEventListener('click', event => {
  if(event.target.dataset.mode){anchor='';setMode(event.target.dataset.mode);calendar();return;}
  if(['prev','next'].includes(event.target.id)){
    const date=new Date(`${viewed}-01T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth()+(event.target.id==='next'?1:-1)*(mode==='dates'?1:mode==='month'?12:120));
    viewed=date.toISOString().slice(0,7);calendar();return;
  }
  const choice = event.target.closest('[data-day]');
  if (!choice && !event.target.dataset.period) return;
  if(choice?.dataset.day){
    const picked=choice.dataset.day;
    if(!anchor){anchor=picked;calendar();return;}
    form.elements.day.value=anchor===picked?picked:[anchor,picked].sort().join('/');
  } else if(choice) form.elements.day.value='';
  else form.elements.day.value = event.target.dataset.period;
  anchor='';
  update();
  picker.open = false;
  picker.querySelector('summary').focus();
});
document.addEventListener('pointerdown', event => { if (!picker.contains(event.target)) picker.open = false; });
document.addEventListener('keydown', event => {
  if (picker.open && event.key === 'Escape') { picker.open = false; picker.querySelector('summary').focus(); }
});
const params = new URLSearchParams(location.hash.slice(1));
for (const el of form.elements) {
  if (el.type === 'checkbox') el.checked = params.get(el.name) === 'on';
  else el.value = params.get(el.name) || '';
}
if(/^\d{1,2}$/.test(form.elements.day.value)) form.elements.day.value='2027-03-'+form.elements.day.value.padStart(2,'0');
if(/^\d{4}-\d\d/.test(form.elements.day.value)) viewed=form.elements.day.value.slice(0,7);
function render() {
  const {q,city,day,topic,open} = form.elements;
  const value = day.value;
  const range = /^\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d$/.test(value) ? value.split('/') : null;
  const isMonth = /^\d{4}-(0[1-9]|1[012])$/.test(value), isYear = /^\d{4}$/.test(value);
  if(isYear){viewed=value+viewed.slice(4);setMode('year');}
  else if(isMonth){viewed=value;setMode('month');}
  else setMode('dates');
  calendar();
  const label = range ? range.map(d=>human(d)).join(' — ') : isYear ? value : isMonth ? `${human(value+'-01',{month:'long'})} ${value.slice(0,4)}` : value ? human(value,{day:'numeric',month:'long',year:'numeric'}).replace(/\s*г\.$/,'') : 'Март 2027';
  document.querySelector('#period').textContent = moreFilters && !value ? 'Все даты' : label;
  if(moreFilters){
    const active=Number(Boolean(topic.value))+Number(open.checked);
    moreFilters.textContent=active?`Фильтры (${active})`:'Фильтры';
  }
  let studioAvailable=false;
  try { studioAvailable=sessionStorage.getItem('eh-prototype-list')!=='yes'; } catch {}
  const paidAvailable=moreFilters && paidRecord.bookingOpen() && ['start','expired','cancelled'].includes(paidRecord.read().state);
  const matches = rows.filter(([d,c,,,title,venue,label,id,,t=label]) =>
    (!value || (range ? range[0] <= `2027-03-${d}` && `2027-03-${d}` <= range[1] : `2027-03-${d}`.startsWith(value))) && (!city.value || city.value === c) &&
    (!topic.value || topic.value === t) && (!open.checked || (studioAvailable && id === 'print-studio') || (paidAvailable && id === 'print-studio-repeat')) &&
    `${title} ${venue}`.toLocaleLowerCase('ru').includes(q.value.trim().toLocaleLowerCase('ru')));
  const dates = [...new Set(matches.map(row => row[0]))];
  document.querySelector('#schedule').innerHTML = dates.map(d => {
    const today = matches.filter(row => row[0] === d);
    const cities = [...new Set(today.map(row => row[1]))];
    return `<section class="day"><h2 class="date"><strong>${d}</strong><span>марта</span><small>Суббота</small></h2><div>${cities.map(c => `<div class="city">${city.value ? '' : `<h3>${c}</h3>`}${today.filter(row => row[1] === c).map(([,,time,zone,title,venue,label,id,image]) => `<article class="entry"><time class="clock">${time}<small>${zone}</small></time><div><h4><a href="event-edition.html#${id}">${title}</a></h4><p class="meta">${venue}<br>${label}</p></div>${image ? `<img src="${image}" alt="">` : ''}</article>`).join('')}</div>`).join('')}</div></section>`;
  }).join('') || '<div class="empty"><h2>Встреч не найдено</h2><p>Попробуйте другую дату, город или тему.</p></div>';
  document.querySelector('output').textContent = `Встречи: ${matches.length}`;
  const selection=new URLSearchParams(location.hash.slice(1));
  if(moreFilters){
    selection.set('catalog','2');
    for(const [id,price] of [['print-studio','Бесплатно'],['print-studio-repeat','125 ₽']]){
      const studio=document.querySelector(`.entry a[href$="#${id}"]`);
      if(!studio)continue;
      const admission=document.createElement('span');
      admission.className='admission';
      admission.textContent=price;
      studio.closest('.entry').querySelector('.meta').after(admission);
    }
  }
  for (const link of document.querySelectorAll('.entry a,.poster-banner')) link.search = selection.toString();
  document.querySelector('#reset').hidden = !(q.value || city.value || day.value || topic.value || open.checked);
}
form.addEventListener('submit', event => event.preventDefault());
function update() {
  const filters = new URLSearchParams();
  for (const [k,v] of new FormData(form)) if (v) filters.set(k,v);
  history.replaceState(null,'',`${location.pathname.split('/').pop()}${filters.size ? `#${filters}` : ''}`);
  render();
}
form.addEventListener('input', update);
window.addEventListener('pageshow',event=>{if(event.persisted) render();});
document.querySelector('#reset').addEventListener('click', () => { form.reset(); form.elements.day.value = ''; update(); form.elements.q.focus(); });
if(moreFilters) paidRecord.watch(render);else render();
