/** The first element in `root` that matches. A missing element is a mistake in the page. */
export const find = <Kind extends Element>(
  root: ParentNode,
  selector: string,
  kind: new () => Kind,
): Kind => {
  const node = root.querySelector(selector);

  if (!(node instanceof kind)) {
    throw new TypeError(`The page has no ${selector}`);
  }

  return node;
};
