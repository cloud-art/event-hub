window.addEventListener(
  "pointerdown",
  () => document.documentElement.setAttribute("data-pointer-focus", ""),
  true,
);
window.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Tab" || event.key === "Escape" || event.key.startsWith("Arrow"))
      document.documentElement.removeAttribute("data-pointer-focus");
  },
  true,
);
