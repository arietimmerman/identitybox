import { createRenderer, nextTick } from 'vue';
export function element(tag, text = '') {
  return {
    tag,
    text,
    children: [],
    parent: null,
    props: {},
    listeners: {},
    style: { display: '' },
    value: '',
    selected: false,
    get tagName() {
      return tag.toUpperCase();
    },
    get textContent() {
      return this.text + this.children.map((child) => child.textContent).join('');
    },
    get options() {
      return this.children.filter((child) => child.tag === 'option');
    },
    set selectedIndex(index) {
      this.options.forEach((option, i) => {
        option.selected = i === index;
      });
    },
    get selectedIndex() {
      return this.options.findIndex((option) => option.selected);
    },
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    removeEventListener(name) {
      delete this.listeners[name];
    },
    getRootNode() {
      return { activeElement: null };
    },
    showModal() {
      this.open = true;
      this.props.open = true;
    },
    close() {
      this.open = false;
      this.props.open = false;
    },
    focus() {
      this.focused = true;
    },
    select() {
      this.selectedText = true;
    },
    setCustomValidity(message) {
      this.props.validationMessage = message;
    },
    setAttribute(name, value) {
      this.props[name] = value;
    },
    removeAttribute(name) {
      delete this.props[name];
    },
  };
}
let teleportRoot = element('body');
export function setTeleportRoot(root) {
  teleportRoot = root;
}
export const renderer = createRenderer({
  querySelector: () => teleportRoot,
  insertStaticContent(content, parent, anchor) {
    const node = element('#static', content);
    node.content = content;
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(index < 0 ? parent.children.length : index, 0, node);
    node.parent = parent;
    return [node, node];
  },
  createElement: (tag) => element(tag),
  createText: (text) => element('#text', text),
  createComment: (text) => element('#comment', text),
  setText: (node, text) => {
    node.text = text;
  },
  setElementText: (node, text) => {
    node.text = text;
    node.children = [];
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  insert(node, parent, anchor) {
    if (node.parent) {
      const children = node.parent.children;
      children.splice(children.indexOf(node), 1);
    }
    node.parent = parent;
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(index < 0 ? parent.children.length : index, 0, node);
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = null;
  },
  patchProp(node, key, _previous, value) {
    node.props[key] = value;
    if (key === 'value') {
      node.value = value;
      node._value = value;
    }
    if (key === 'type') node.type = value;
  },
});
export function flatten(node) {
  return [node, ...node.children.flatMap(flatten)];
}

export async function settle() {
  await nextTick();
  await new Promise(setImmediate);
  await nextTick();
}
