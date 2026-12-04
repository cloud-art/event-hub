(() => {
  const catalog = document.querySelector('#catalog');
  const page = document.querySelector('#page');
  const city = document.querySelector('#city');
  const entries = [
    { id: 'studio', time: '10:00 UTC+3', venue: 'Мастерская на набережной', speaker: 'Анна Белова',
      program: ['Знакомство с мастерской', 'Показ печатных техник'] },
    { id: 'archive', time: '16:00 UTC+5', venue: 'Читальный зал', speaker: 'Олег Лапин',
      program: ['Разбор архивных планов', 'Обсуждение находок'] }
  ].map((entry, i) => {
    const article = catalog.querySelectorAll('article')[i];
    return { ...entry, title: article.querySelector('h2').textContent, image: article.querySelector('img').getAttribute('src'),
      date: article.querySelector('.meta').textContent, description: article.lastElementChild.textContent };
  });
  const studio = entries[0];
  // Запись принадлежит только открытому экземпляру журнала, без общего хранилища.
  let state = 'empty';
  city.addEventListener('change', () => {
    for (const article of catalog.querySelectorAll('article')) {
      article.hidden = city.selectedIndex !== 0 && article.dataset.city !== city.value;
    }
  });

  function render() {
    const route = location.hash.slice(1);
    const entry = entries.find(item => item.id === route);
    const destination = state === 'empty' ? 'register' : state;
    const action = (href, label, step) => `<a class="action" href="#${href}" data-step="${step}">${label}</a>`;
    const dateLine = item => `<p class="meta">${item.date} / ${item.time}</p>`;
    let html = '';
    if (entry) {
      html = `<div class="detail"><div><h1>${entry.title}</h1>${dateLine(entry)}
        <p>${entry.venue}</p><p>${entry.description}</p>
        ${entry === studio ? action(destination, state === 'empty' ? 'Демонстрационная запись' : 'К моей записи', 'register') : ''}
        <h2>Программа</h2><ol>${entry.program.map(title => `<li>${title}</li>`).join('')}</ol>
        <p>Спикер: ${entry.speaker}</p></div><img src="${entry.image}" alt=""></div>`;
    } else if (['register','pending','confirmed'].includes(route)) {
      if (route !== destination) {
        location.replace(`#${destination}`);
        return;
      }
      const step = route === 'register'
        ? `<h2>Демонстрационная запись</h2><p>Без личных данных и списания денег.</p>
          <form><button class="action" data-step="pending">Оформить демозапись</button></form>`
        : route === 'pending'
          ? `<h2>Ожидание подтверждения оплаты</h2><p>Это демонстрация. Деньги не списываются.</p>
            <button type="button" class="action" data-step="confirm">Завершить демонстрационное подтверждение</button>`
          : `<h2>Демозапись подтверждена</h2><p>Реальной оплаты не было.</p>${action('mine', 'Мои мероприятия', 'account')}`;
      html = `<div class="form"><h1>${studio.title}</h1>${dateLine(studio)}${step}</div>`;
    } else if (route === 'mine') {
      html = `<h1>Мои мероприятия</h1>${state === 'empty' ? '<p>Записей пока нет.</p>' :
        `<div class="record"><img src="${studio.image}" alt=""><div><h2><a href="#studio">${studio.title}</a></h2>
        ${dateLine(studio)}<p>${state === 'confirmed' ? 'Демозапись подтверждена' : '<a href="#pending">Ожидание подтверждения оплаты</a>'}</p></div></div>`}`;
    }
    catalog.hidden = Boolean(html);
    page.hidden = !html;
    page.innerHTML = html ? `<a href="#catalog">К выпуску</a>${html}` : '';
    document.title = `${page.querySelector('h1')?.textContent || 'Журнал встреч'} | EventHub`;
  }
  page.addEventListener('submit', event => {
    event.preventDefault();
    if (state !== 'empty') return;
    state = 'pending';
    location.hash = 'pending';
  });
  page.addEventListener('click', event => {
    if (state !== 'pending' || !event.target.closest('[data-step="confirm"]')) return;
    state = 'confirmed';
    location.hash = 'confirmed';
  });
  window.addEventListener('hashchange', () => {
    render();
    document.querySelector('main').focus({ preventScroll:true });
    window.scrollTo(0, 0);
  });
  render();
})();
