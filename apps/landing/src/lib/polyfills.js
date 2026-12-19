// Small fallbacks for older phones (e.g. Android 8 with Chrome/WebView < 86) so the app still starts there.
// Loaded first by main.js. Each one is added only when the browser lacks it.
/* eslint-disable no-extend-native */
const def = (obj, name, fn) => { if (obj && !obj[name]) Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true }); };

if (typeof globalThis === 'undefined') window.globalThis = window;

def(Object, 'fromEntries', (it) => { const o = {}; for (const [k, v] of it) o[k] = v; return o; });

def(Promise, 'allSettled', (list) => Promise.all(Array.from(list, (p) => Promise.resolve(p).then(
  (value) => ({ status: 'fulfilled', value }),
  (reason) => ({ status: 'rejected', reason })))));

def(Array.prototype, 'flat', function flat(depth = 1) {
  return depth < 1 ? this.slice() : this.reduce((a, v) => a.concat(Array.isArray(v) ? v.flat(depth - 1) : v), []);
});
def(Array.prototype, 'flatMap', function flatMap(fn, self) { return this.map(fn, self).flat(1); });
def(Array.prototype, 'at', function at(i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
def(String.prototype, 'replaceAll', function replaceAll(a, b) {
  return a instanceof RegExp ? this.replace(a, b) : this.split(a).join(typeof b === 'function' ? b(a) : b);
});

const replaceChildren = function replaceChildren(...nodes) { while (this.lastChild) this.removeChild(this.lastChild); if (nodes.length) this.append(...nodes); };
[Element.prototype, Document.prototype, DocumentFragment.prototype].forEach((p) => def(p, 'replaceChildren', replaceChildren));

if (typeof AbortSignal !== 'undefined') def(AbortSignal, 'timeout', (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; });
