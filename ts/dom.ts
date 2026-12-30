// Building DOM safely. Other people's profiles are untrusted text, so nothing here ever parses HTML: strings become
// text nodes, and attributes are set as attributes. There is no markup-from-strings API used anywhere in this client
// (a test greps the compiled files to keep it that way).

export type Child = Node | string | number | false | null | undefined | Child[];
export type Attrs = {
  [name: string]: string | number | boolean | null | undefined | ((event: Event & { target: any }) => unknown);
};

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class') el.className = String(value);
    else if (name.startsWith('on') && typeof value === 'function') el.addEventListener(name.slice(2), value as EventListener);
    else if (name === 'value') (el as unknown as HTMLInputElement).value = String(value);
    else if (name === 'checked' || name === 'disabled' || name === 'selected') (el as unknown as Record<string, boolean>)[name] = Boolean(value);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

function* flatten(items: Child[]): Generator<Exclude<Child, Child[]>> {
  for (const item of items) {
    if (Array.isArray(item)) yield* flatten(item);
    else yield item;
  }
}

export function append<T extends Element>(el: T, children: Child[]): T {
  for (const child of flatten(children)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function mount(root: Element, ...nodes: Child[]): Element {
  root.replaceChildren();
  return append(root, nodes);
}
