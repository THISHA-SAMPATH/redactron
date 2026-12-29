// A small DOM for the page extractor, run in a vm: enough of selectors, layout and hit-testing for its layer rules.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = path => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const matchOne = (node, selector) => {
  const not = /:not\(([^)]*)\)/.exec(selector);
  if (not && matchOne(node, not[1])) return false;
  const rest = selector.replace(/:not\([^)]*\)/, ""), tag = /^[a-z][a-z0-9]*/i.exec(rest)?.[0];
  if (tag && tag.toUpperCase() !== node.tagName) return false;
  if (rest.includes(":modal") && !node.nativeModal) return false;
  for (const [, key, value] of rest.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g))
    if (value === undefined ? !(key in node.attrs) : node.attrs[key] !== value) return false;
  return true;
};
export function h(tag, attrs = {}, children = [], more = {}) {
  const node = { tagName: tag.toUpperCase(), attrs, children, nodeType: 1, isConnected: true, parentElement: null, tabIndex: 0, isContentEditable: false, disabled: false, zIndex: "auto", labels: [], rect: [10, 10, 100, 30], ...more };
  children.forEach((child, i) => { child.parentElement = node; child.nextElementSibling = children[i + 1] || null; child.previousElementSibling = children[i - 1] || null; });
  node.innerText = node.text || attrs["aria-label"] || "";
  node.getAttribute = key => attrs[key] ?? null;
  node.matches = selector => selector.split(",").some(one => matchOne(node, one.trim()));
  node.closest = selector => { for (let n = node; n; n = n.parentElement) if (n.matches(selector)) return n; return null; };
  node.all = () => children.flatMap(child => [child, ...child.all()]);
  node.querySelectorAll = selector => (selector === "*" ? node.all() : node.all().filter(n => n.matches(selector)));
  node.querySelector = selector => node.querySelectorAll(selector)[0] || null;
  node.contains = other => other === node || node.all().includes(other);
  node.getBoundingClientRect = () => {
    const [x, y, width, height] = node.rect;
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  };
  return node;
}
// The nodes at a point, topmost first: the highest z-index on the way up, then the last in the document. Inert nodes and
// nodes with pointer-events: none are skipped, as a browser does.
const layerOf = node => { let z = 0; for (let n = node; n; n = n.parentElement) z = Math.max(z, Number.parseInt(n.zIndex, 10) || 0); return z; };
const stack = (body, x, y) => body.all().map((node, index) => ({ node, index, z: layerOf(node) })).filter(({ node }) => {
  const r = node.getBoundingClientRect();
  return !(node.hidden || node.noPointer || node.closest("[inert]") || x < r.left || x >= r.right || y < r.top || y >= r.bottom);
}).sort((a, b) => b.z - a.z || b.index - a.index).map(({ node }) => node);
export async function read(children, opts) {
  const body = h("body", {}, children);
  const document = { querySelectorAll: body.querySelectorAll, getElementById: id => body.all().find(n => n.attrs.id === id) || null, title: "Page", body, elementsFromPoint: (x, y) => stack(body, x, y) };
  const window = { innerHeight: 800, innerWidth: 1200, Redactron: {}, getComputedStyle: node => ({ display: "block", visibility: node.hidden ? "hidden" : "visible", opacity: node.opacity || "1", backgroundColor: node.background || "rgba(0, 0, 0, 0)", zIndex: node.zIndex, cursor: node.cursor || "auto", pointerEvents: node.noPointer ? "none" : "auto", position: "static" }) };
  const context = { window, document, location: { origin: "https://a.test", pathname: "/", href: "https://a.test/", hash: "" }, URL };
  runInNewContext(await source("src/redaction.js"), context);
  runInNewContext(await source("src/pageStateExtractor.js"), context);
  const { snapshot } = await window.Redactron.extractSnapshot(opts);
  return { snapshot, behind: snapshot.elements.filter(el => el.behindModal).map(el => el.accessibleName), names: snapshot.elements.map(el => el.accessibleName) };
}
