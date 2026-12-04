{
  const bar=document.querySelector('[data-section]');
  bar.classList.add('edition-bar');
  const nav=document.createElement('nav');
  nav.setAttribute('aria-label','Разделы сайта');
  for(const [section,title,url] of [['catalog','Каталог','catalog-edition.html'],['account','Мои мероприятия','account-edition.html']]){
    const link=document.createElement('a');
    link.textContent=title;link.href=url;
    if(bar.dataset.section===section)link.setAttribute('aria-current',location.pathname.endsWith('/'+url)?'page':'location');
    nav.append(link);
  }
  bar.append(nav);
  function showIdentity(){
    let email='';
    try{if(sessionStorage.getItem('eventhub-demo-guest-login')==='yes')email=sessionStorage.getItem('eh-account-email')||'guest@example.test';}catch{}
    nav.querySelector('[data-staff]')?.remove();
    if(email==='organizer@example.test'){
      const staff=document.createElement('a');staff.dataset.staff='';staff.href='organizer-edition.html';staff.textContent='Участники';
      if(bar.dataset.section==='organizer')staff.setAttribute('aria-current','page');
      nav.append(staff);
    }
    const identity=document.createElement(email?'details':'a');
    identity.className='header-identity';
    if(email){
      const record=paidRecord.read();
      const member=[...(record.members||[]),...(record.cancellations||[])].find(m=>m.email?.toLowerCase()===email.toLowerCase() && m.name?.trim() && m.name!=='Вы');
      identity.innerHTML='<summary></summary><div class="identity-panel"><strong></strong><small>Email</small><span></span><button type="button" class="btn ghost">Выйти</button></div>';
      identity.querySelector('summary').textContent=email;
      identity.querySelector('strong').textContent=member?.name||(paidRecord.owner?'Демоучастник':'Имя не указано');
      identity.querySelector('span').textContent=email;
      identity.querySelector('button').onclick=()=>{
        sessionStorage.removeItem('eh-account-email');
        sessionStorage.removeItem('eventhub-demo-guest-login');
        location.replace('catalog-edition.html');
      };
    }else{
      identity.href='guest-access.html?account=1#login';identity.textContent='Войти';
    }
    bar.querySelector('.header-identity')?.remove();
    bar.append(identity);
  }
  document.addEventListener('pointerdown',e=>{
    const menu=bar.querySelector('details[open]');
    if(menu&&!menu.contains(e.target))menu.open=false;
  });
  document.addEventListener('keydown',e=>{
    const menu=bar.querySelector('details[open]');
    if(menu&&e.key==='Escape'){menu.open=false;menu.querySelector('summary').focus();}
  });
  showIdentity();window.addEventListener('pageshow',showIdentity);
}
