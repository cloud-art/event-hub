const [day,city,time,zone,title,venue]=rows.find(row=>row[7]==='print-studio');
const card=document.querySelector('#back');
card.search=location.search;
const filters=new URLSearchParams(location.search);
const accountLogin=filters.has('account');
const organizerLogin=filters.has('organizer');
const brand=document.querySelector('#brand');
if(filters.get('catalog')!=='2') brand.href='catalog-reference.html';
filters.delete('catalog');
brand.hash=filters.toString();
document.querySelector('#meeting').textContent=title;
document.querySelector('#when').textContent=`${day} марта 2027, ${time} ${zone}`;
document.querySelector('#where').textContent=`${city}, ${venue}`;
const form=document.querySelector('form'), heading=document.querySelector('h1'), alertBox=form.querySelector('[role=alert]');
const views={
  login:['Вход','Войдите, чтобы продолжить запись на встречу.','Войти','#create','Создать аккаунт'],
  create:['Создание аккаунта','После создания аккаунта подтвердите email. Место пока не бронируется.','Создать аккаунт','#login','Уже есть аккаунт? Войти'],
  verify:['Подтверждение email','В рабочем сервисе на почту придёт ссылка для подтверждения адреса.','','#verified','Подтвердить в демоверсии'],
  verified:['Email подтверждён','Теперь войдите, чтобы продолжить запись.','','#login','Перейти ко входу']
};
if(accountLogin){
  brand.href='catalog-edition.html';card.href='account-edition.html';card.textContent='‹ В кабинет';
  const [,city,time,zone,title,venue]=rows.find(row=>row[7]==='print-studio-repeat');
  document.querySelector('#meeting').textContent=title;
  document.querySelector('#when').textContent=`20 марта 2027, ${time} ${zone}`;
  document.querySelector('#where').textContent=`${city}, ${venue}`;
  views.login[1]='Введите email, на который оформлена запись.';
  form.querySelector('#email').defaultValue='';
  alertBox.textContent='Проверьте email участника и демонстрационный пароль.';
  document.querySelector('#entry small').textContent='Демоверсия. Пароль заполнен. Для входа заказчика используйте guest@example.test.';
}
if(organizerLogin){
  brand.href='catalog-edition.html';card.href='organizer-edition.html';card.textContent='‹ К списку участников';
  views.login[1]='Вход в кабинет организатора.';
  form.querySelector('#email').defaultValue='organizer@example.test';
  alertBox.textContent='Проверьте данные демонстрационного организатора.';
  document.querySelector('#entry small').textContent='Демонстрационный аккаунт организатора. Данные для входа заполнены.';
}
function render(focus){
  const [name,intro,submit,target,secondary]=views[location.hash.slice(1)]||views.login;
  heading.textContent=name;document.title=`${name} | EventHub`;
  document.querySelector('.intro').textContent=intro;
  form.hidden=!submit;form.reset();alertBox.hidden=true;
  form.querySelector('button').textContent=submit;
  document.querySelector('.secondary').innerHTML=accountLogin?'':`<a class="btn ghost" href="${target}">${secondary}</a>`;
  if(focus) heading.focus();
}
form.addEventListener('submit',e=>{
  e.preventDefault();
  const email=form.querySelector('#email').value.trim().toLowerCase(),record=paidRecord.read();
  const invited=accountLogin && [...(record.members||[]),...(record.cancellations||[])].some(m=>m.email?.toLowerCase()===email);
  const organizer=(accountLogin||organizerLogin)&&email==='organizer@example.test';
  if((organizerLogin?!organizer:email!=='guest@example.test'&&!invited&&!organizer)||form.querySelector('#password').value!=='eventhub-demo'){alertBox.hidden=false;return;}
  if(location.hash==='#create'){location.hash='verify';return;}
  try {sessionStorage.setItem('eh-account-email',email);sessionStorage.setItem('eventhub-demo-guest-login','yes');}
  catch {document.querySelector('.intro').textContent='Для демонстрационного входа разрешите хранение данных вкладки.';return;}
  if(organizer){location.replace('organizer-edition.html');return;}
  if(accountLogin){location.replace('account-edition.html');return;}
  const resume=new URL(card.href);
  resume.searchParams.set('confirm','1');
  location.replace(resume.href);
});
window.addEventListener('hashchange',()=>render(true));
render(false);
