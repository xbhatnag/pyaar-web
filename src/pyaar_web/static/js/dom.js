// Building DOM safely. Other people's profiles are untrusted text, so nothing here ever parses HTML: strings become
// text nodes, and attributes are set as attributes. There is no markup-from-strings API used anywhere in this client
// (a test greps the compiled files to keep it that way).
export function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs ?? {})) {
        if (value === undefined || value === null || value === false)
            continue;
        if (name === 'class')
            el.className = String(value);
        else if (name.startsWith('on') && typeof value === 'function')
            el.addEventListener(name.slice(2), value);
        else if (name === 'value')
            el.value = String(value);
        else if (name === 'checked' || name === 'disabled' || name === 'selected')
            el[name] = Boolean(value);
        else
            el.setAttribute(name, value === true ? '' : String(value));
    }
    append(el, children);
    return el;
}
function* flatten(items) {
    for (const item of items) {
        if (Array.isArray(item))
            yield* flatten(item);
        else
            yield item;
    }
}
export function append(el, children) {
    for (const child of flatten(children)) {
        if (child === undefined || child === null || child === false)
            continue;
        el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
}
export function mount(root, ...nodes) {
    root.replaceChildren();
    return append(root, nodes);
}
