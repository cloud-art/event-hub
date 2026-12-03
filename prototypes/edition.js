// Вторая редакция меняет представление; фильтры, данные и запись остаются общими.
const cover = e => `<div class="cover ${e.id}"><span>${e.topic}</span><b>${e.day}<em>марта</em></b></div>`;
const dateBlock = e => `<div class="date-block"><b>${e.day}</b><span>марта</span></div>`;
window.edition = {
  entry(e) {
    const title = `<h2><a href="#event/${e.id}">${e.title}</a></h2>`;
    const facts = `<div class="event-facts"><strong>${e.city}</strong><time>${e.time} (${e.zone})</time><span class="${e===events[0]&&!booked?'available':'neutral'}">${remaining(e)}</span></div>`;
    return mode === 'poster'
      ? `<article><div class="print-sheet">${cover(e)}${title}</div>${facts}<p>${e.intro}</p></article>`
      : `<article>${dateBlock(e)}<div class="row-title">${title}<p>${e.intro}</p></div>${facts}</article>`;
  },
  catalog() {
    main.querySelector('small').remove();
    const h = main.querySelector('h1');
    h.textContent = mode === 'poster' ? 'Афиша событий' : 'Программа встреч';
    h.insertAdjacentHTML('afterend','<div class="month">Март 2027</div>');
    const form = main.querySelector('form');
    const box = document.createElement('details');
    box.className = 'filter-box';
    box.open = !matchMedia('(max-width: 700px)').matches || Object.values(filters).some(Boolean);
    box.innerHTML = '<summary>Фильтры</summary>';
    form.before(box);box.append(form);
  },
  detail(e) {
    const detail = main.querySelector('.detail');
    const aside = detail.querySelector('aside');
    const program = `<section class="program"><h2>Программа</h2><ol>${e.program.map(p=>`<li>${p}</li>`).join('')}</ol><h2>Спикер</h2><p>${e.speaker}</p></section>`;
    detail.innerHTML = mode === 'poster'
      ? `<div class="print-sheet">${cover(e)}<h1>${e.title}</h1></div><div class="story"><p>${e.intro}</p>${program}</div>`
      : `<div class="lead">${dateBlock(e)}<div><h1>${e.title}</h1><p>${e.intro}</p></div></div>${program}`;
    detail.append(aside);
  }
};
