{
  let pressedControl;
  function clearPointerFocus() {
    pressedControl?.removeAttribute('data-pointer-focus');
    pressedControl = null;
  }
  document.addEventListener('pointerdown', event => {
    clearPointerFocus();
    const target = event.target.closest('input, select, textarea, button, .btn, label');
    pressedControl = target?.closest('label')?.control ?? target;
    pressedControl?.setAttribute('data-pointer-focus', '');
  }, true);
  document.addEventListener('focusout', event => {
    if (event.target === pressedControl) clearPointerFocus();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Tab') clearPointerFocus();
  }, true);
}
