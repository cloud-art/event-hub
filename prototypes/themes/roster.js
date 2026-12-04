// Один и тот же пример для сравнения плотности и статусов в двух темах.
{
  const body=document.querySelector('tbody');
  const decorate=rows=>{
    for(const row of rows){
      const cell=row.cells[2],badge=document.createElement('span');
      badge.className='roster-status';
      badge.textContent=cell.textContent;
      if(cell.textContent===paidRecord.labels.cancelled)badge.classList.add('cancelled');
      if(cell.textContent===paidRecord.labels.confirmed)badge.classList.add('confirmed');
      cell.replaceChildren(badge);
    }
  };
  new MutationObserver(changes=>{
    for(const change of changes)decorate(change.addedNodes);
  }).observe(body,{childList:true});
  const meeting=document.querySelector('#meeting'),cancelled=document.querySelector('#cancelled');
  meeting.value='sample';
  meeting.dispatchEvent(new Event('change'));
  cancelled.checked=true;
  cancelled.dispatchEvent(new Event('change'));
}
