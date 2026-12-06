const supports = CSS.supports.bind(CSS);
CSS.supports = (...args) => args[0] !== "selector(:popover-open)" && supports(...args);
for (const method of ["matches", "querySelector"]) {
  const original = Element.prototype[method];
  Element.prototype[method] = function (selector) {
    if (selector === ":popover-open") throw new DOMException(selector, "SyntaxError");
    return original.call(this, selector);
  };
}
