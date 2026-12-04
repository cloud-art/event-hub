(() => {
  const catalog = document.querySelector('#catalog');
  const screen = document.querySelector('#screen');
  const studio = 'print-studio';
  const events = {
    'print-studio': {
      day: 20, title: 'Студия печатной графики', when: '10:00 UTC+3',
      place: 'Казань, Мастерская на набережной', speaker: 'Анна Белова',
      description: 'Открытая встреча о ручной печати: от эскиза до первого оттиска.',
      program: ['Знакомство с мастерской', 'Показ печатных техник'],
    },
    'city-archive': {
      day: 27, title: 'Как читать городской архив', when: '16:00 UTC+5',
      place: 'Екатеринбург, Читальный зал', speaker: 'Олег Лапин',
      description: 'Встреча о том, что планы и фотографии рассказывают об истории улиц.',
      program: ['Разбор архивных планов', 'Обсуждение находок'],
    },
  };
  events['print-studio-repeat'] = {...events[studio], title:'Студия печатной графики: второй сеанс', when:'14:00 UTC+3', description:'Демонстрационный сеанс без записи.'};
  events['city-archive-extra'] = {...events['city-archive'], title:'Как читать городской архив: дополнительная встреча', day:20, description:'Демонстрационный сеанс без записи.'};
  let booking = 'empty';
  const calendar = document.querySelector('.calendar');
  calendar.innerHTML = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(d => `<small>${d}</small>`).join('')
    + Array.from({length: 31}, (_, i) => [20, 27].includes(i + 1)
      ? `<strong>${i + 1}</strong>` : `<span>${i + 1}</span>`).join('');

  document.querySelector('#city').addEventListener('change', ({target}) => {
    for (const row of catalog.querySelectorAll('.row')) {
      row.hidden = target.selectedIndex !== 0 && row.dataset.city !== target.value;
    }
  });

  const back = '<a class="back" href="#catalog">К расписанию</a>';
  const account = '<a class="action" href="#account" data-step="account">Мои мероприятия</a>';
  const price = 'Демонстрационная оплата. Деньги не списываются.';
  function render(focus = true) {
    let page = location.hash.slice(1);
    if (!Object.hasOwn(events, page) && !['register', 'pending', 'confirmed', 'account'].includes(page)) page = 'catalog';
    if (['register', 'pending', 'confirmed'].includes(page)) {
      page = {empty: 'register', pending: 'pending', confirmed: 'confirmed'}[booking];
    }
    catalog.hidden = page !== 'catalog';
    screen.hidden = !catalog.hidden;
    for (const link of document.querySelectorAll('nav a')) {
      if (link.hash === (page === 'account' ? '#account' : '#catalog')) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const e = events[page] || events[studio];
    let title = e.title;
    let body;
    if (Object.hasOwn(events, page)) {
      const action = page !== studio ? '' : booking === 'confirmed' ? account : booking === 'pending'
        ? '<a class="action" href="#pending">К ожиданию подтверждения</a>'
        : `<p>${price}</p><a class="action" href="#register" data-step="register">Демонстрационная запись</a>`;
      body = `<p>${e.description}</p>${action}<h2>Программа</h2><ol>${e.program.map(p => `<li>${p}</li>`).join('')}</ol><p>Ведущий: ${e.speaker}</p>`;
    } else if (page === 'register') {
      title = 'Демонстрационная запись';
      body = `<p>1 участник. Демонстрационная бронь на 15 минут.</p><p>${price}</p>
        <form><button class="action" data-step="pending">Оформить демо-запись</button></form>`;
    } else if (page === 'pending') {
      title = 'Ожидание подтверждения оплаты';
      body = '<p>Демонстрационная запись ещё не подтверждена.</p><button class="action" type="button" data-step="confirm">Завершить демонстрационное подтверждение</button>';
    } else if (page === 'confirmed') {
      title = 'Демонстрационная запись подтверждена';
      body = account;
    } else if (page === 'account') {
      title = 'Мои мероприятия';
      body = booking === 'pending' ? '<a class="action" href="#pending">Ожидание подтверждения оплаты</a>' : '<p>Демонстрационная запись подтверждена.</p>';
    }
    if (page !== 'catalog') {
      screen.innerHTML = page === 'account' && booking === 'empty'
        ? `${back}<h1 tabindex="-1">${title}</h1><p>Записей пока нет.</p>`
        : `${back}<div class="detail"><div class="stamp"><b>${e.day}</b> марта 2027</div>
          <div class="content"><h1 tabindex="-1">${title}</h1>${title === e.title ? '' : `<h2><a href="#print-studio">${e.title}</a></h2>`}
          <p>${e.when}<br>${e.place}</p>${body}</div></div>`;
    }
    document.title = `${page === 'catalog' ? catalog.querySelector('h1').textContent : title} | EventHub`;
    if (focus) {
      (catalog.hidden ? screen : catalog).querySelector('h1').focus({preventScroll: true});
      window.scrollTo(0, 0);
    }
  }
  screen.addEventListener('submit', event => {
    event.preventDefault();
    if (booking !== 'empty') return;
    booking = 'pending';
    location.hash = 'pending';
    render();
  });
  screen.addEventListener('click', event => {
    if (booking !== 'pending' || !event.target.closest('[data-step="confirm"]')) return;
    booking = 'confirmed';
    location.hash = 'confirmed';
    render();
  });
  window.addEventListener('hashchange', () => render());
  render(false);
})();
