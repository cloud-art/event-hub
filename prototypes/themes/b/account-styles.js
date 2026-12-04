{
  const records = document.querySelector('#records');
  function styleBookings() {
    for (const state of records.querySelectorAll('.state')) {
      state.classList.toggle('confirmed', state.textContent === paidRecord.labels.confirmed);
    }
    for (const button of records.querySelectorAll('.result button.outlined')) {
      button.classList.replace('outlined', 'ghost');
    }
  }
  styleBookings();
  new MutationObserver(styleBookings).observe(records, {childList: true});
}
