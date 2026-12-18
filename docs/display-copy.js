export function withoutSentenceStops(value) {
  return value
    .replace(/。+(?=[ \t]*[^\s。！？、，；：」』】）〉》”’])/gu, '，')
    .replace(/。/g, '')
    .replace(/\.{3,}/g, '…')
    .replace(/(?<=\p{Script=Han})\.(?=\p{Script=Han})/gu, '，')
    .replace(/\.(?=\s|$|["')\]”’」』】）])/g, '');
}

export function prepareDisplayCopy(root) {
  const document = root.ownerDocument;
  const attributes = ['placeholder', 'aria-label', 'title', 'alt'];
  const skip = 'script, style, textarea, [contenteditable]';

  function updateText(node) {
    if (node.parentElement?.closest(skip)) return;
    const value = withoutSentenceStops(node.data);
    if (value !== node.data) node.data = value;
  }

  function updateAttribute(element, attribute) {
    const original = element.getAttribute(attribute);
    if (original === null) return;
    const value = withoutSentenceStops(original);
    if (value !== original) element.setAttribute(attribute, value);
  }

  function update(node) {
    if (node.nodeType === 3) {
      updateText(node);
      return;
    }
    if (node.nodeType !== 1) return;
    const walker = document.createTreeWalker(node, 4);
    while (walker.nextNode()) updateText(walker.currentNode);
    const selector = attributes.map(attribute => '[' + attribute + ']').join(',');
    for (const element of [node, ...node.querySelectorAll(selector)]) {
      for (const attribute of attributes) updateAttribute(element, attribute);
    }
  }

  update(root);
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') updateText(record.target);
      else if (record.type === 'attributes') updateAttribute(record.target, record.attributeName);
      else for (const node of record.addedNodes) update(node);
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });
}
