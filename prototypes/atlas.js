(() => {
  const byId = id => document.getElementById(id);
  const titles = {
    register: "Демонстрационная запись",
    pending: "Ожидание подтверждения оплаты",
    confirmed: "Подтверждение завершено",
    account: "Мои мероприятия"
  };
  let status = "empty";

  function show(view) {
    if (view === "register" && status !== "empty") view = status;
    const booking = Object.hasOwn(titles, view);
    for (const id of ["catalog", "studio", "archive", ...Object.keys(titles)]) {
      byId(id).hidden = view !== id;
    }
    byId("inner").hidden = view === "catalog";
    byId("booking").hidden = !booking;
    if (booking) {
      byId("booking").querySelector("h1").textContent = titles[view];
      byId("receipt").hidden = view === "account" && status === "empty";
      if (view === "account") {
        byId("account").querySelector("p").textContent = {
          empty: "Записей пока нет.",
          pending: titles.pending,
          confirmed: "Демонстрационная запись подтверждена."
        }[status];
        byId("account").querySelector("button").hidden = status !== "pending";
      }
    }
    const heading = byId(booking ? "booking" : view).querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  byId("city").addEventListener("change", ({ target }) => {
    for (const place of document.querySelectorAll("[data-city]")) {
      place.hidden = target.selectedIndex !== 0 && target.value !== place.dataset.city;
    }
  });
  document.querySelectorAll("[data-view]").forEach(button => {
    button.addEventListener("click", () => show(button.dataset.view));
  });
  byId("register").addEventListener("submit", event => {
    event.preventDefault();
    status = "pending";
    show(status);
  });
  document.querySelector('[data-step="confirm"]').addEventListener("click", () => {
    status = "confirmed";
    show(status);
  });
})();
