// Собираем автономную страницу из существующей таблицы: file:// не позволяет fetch соседнего HTML.
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(__dirname, '../../../../prototypes');
const source = fs.readFileSync(path.join(base, 'themes/b/organizer-edition.html'), 'utf8');
const logic = fs.readFileSync(path.join(base, 'organizer-edition.js'), 'utf8');
function part(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error(`Изменился исходник списка: ${start}`);
  return text.slice(a,b);
}
const table = part(source, '<section id="roster"', '</main>').replace('src="press.svg"', 'src="../../../../prototypes/themes/b/press.svg"');
const controls = part(logic,'const pageSize','function render()');
const filter = part(logic,'  const occupied=',"render();window.addEventListener");
const page = `<!doctype html>
<!-- Производный файл. Источники и команда сборки: build-roster.cjs. -->
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Список участников | EventHub</title>
${['catalog-reference.css','organizer-edition.css','themes/b/theme.css'].map(s=>`<link rel="stylesheet" href="../../../../prototypes/${s}">`).join('\n')}
<link rel="stylesheet" href="card.css">
<style>html:lang(en) .scroll td:nth-child(4)::before{content:none}@media(max-width:680px){html:lang(en) .scroll td:nth-child(4)::before{content:'Registration date: '}}</style>
<script src="../../../../prototypes/reference-events.js"></script><script src="language.js"></script>
</head><body><a class="skip" href="#main">К участникам</a>
<header><div class="wrap top edition-bar"><a class="brand" id="home">EventHub</a><nav><a id="back">Мои мероприятия</a><a id="language"></a></nav></div></header>
<main class="wrap" id="main"><div class="mast"><h1>Список участников</h1></div>
<details class="examples"><summary>Условия просмотра</summary><label>Проверка прав <select id="access"><option value="ok">Доступ разрешён</option><option value="denied">Нет доступа</option><option value="unavailable">Не удалось проверить права</option></select></label></details>
<p id="notice" role="status"></p>${table}</main><footer><div class="wrap footer-bar">EventHub</div></footer>
<script src="roster.js"></script><script>
${controls}
function render(){
  if(!allowed()){
    clearExport();shown=[];signature=null;el('roster').hidden=true;
    document.querySelector('tbody').replaceChildren();document.querySelector('table').hidden=true;
    el('notice').textContent=tr(el('access').value==='unavailable'?'Не удалось проверить права':'Нет доступа');return;
  }
  el('notice').textContent='';el('roster').hidden=false;
  const {event,list}=entries(),[day,city,time,zone,,venue]=event;
${filter.replace("['Имя','E-mail','Статус','Дата записи'],...shown","['Имя','E-mail','Статус','Дата записи'].map(tr),...shown.map(localRow)")}
start();
</script></body></html>
`;
const target = path.join(__dirname,'roster.html');
if(process.argv.includes('--check')) require('node:assert/strict').equal(fs.readFileSync(target,'utf8'),page);
else fs.writeFileSync(target,page);
