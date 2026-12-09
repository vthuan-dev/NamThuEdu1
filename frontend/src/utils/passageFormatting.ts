import { normalizePassageText, sanitizeRichContent } from "./examUtils";

interface PassageHighlight {
  startOffset: number;
  endOffset: number;
  id: string;
  color: string;
}

/** Keep author formatting while using visible text offsets for student notes. */
export function formatPassageHtml(
  raw: string,
  highlights: PassageHighlight[] = [],
  markers = false,
): string {
  const root = document.createElement("div");
  const tags: string[] = [];
  // Preserve inline formatting through the existing paragraph/entity cleanup.
  const safe = sanitizeRichContent(raw).replace(
    /<\/?(?:b|strong|i|em|u|s|sup|sub|span)\b[^>]*>/gi,
    (tag) => {
      tags.push(tag);
      return `\uE000${tags.length - 1}\uE001`;
    },
  );
  const text = normalizePassageText(safe);
  root.textContent = text;
  root.innerHTML = root.innerHTML.replace(/\uE000(\d+)\uE001/g, (_, index) => tags[Number(index)]);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const sorted = [...highlights].sort((a, b) => a.startOffset - b.startOffset);
  let offset = 0;
  for (const node of nodes) {
    const value = node.data;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const range of sorted) {
      const start = Math.max(cursor, range.startOffset - offset, 0);
      const end = Math.min(value.length, range.endOffset - offset);
      if (start >= end) continue;
      fragment.append(value.slice(cursor, start));
      const mark = document.createElement("mark");
      mark.className = "highlight-mark cursor-pointer";
      mark.dataset.highlightId = range.id;
      mark.dataset.hid = range.id;
      mark.style.backgroundColor = range.color;
      mark.textContent = value.slice(start, end);
      fragment.append(mark);
      cursor = end;
    }
    fragment.append(value.slice(cursor));
    offset += value.length;
    node.replaceWith(fragment);
  }
  if (markers) {
    const markerWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const markerNodes: Text[] = [];
    while (markerWalker.nextNode()) markerNodes.push(markerWalker.currentNode as Text);
    for (const node of markerNodes) {
      const fragment = document.createDocumentFragment();
      const re = /\[([ABCD])\]/g;
      let cursor = 0;
      for (const match of node.data.matchAll(re)) {
        fragment.append(node.data.slice(cursor, match.index));
        const badge = document.createElement("span");
        badge.className = "inline-flex items-center justify-center rounded-md bg-teal-100 text-teal-700 font-bold";
        badge.textContent = match[0];
        fragment.append(badge);
        cursor = match.index! + match[0].length;
      }
      fragment.append(node.data.slice(cursor));
      node.replaceWith(fragment);
    }
  }
  return root.innerHTML;
}
