import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { transformSync } from 'esbuild';

// Set up the DOM before React DOM and Testing Library detect their environment.
const { window } = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'https://example.org/pubpub/',
  pretendToBeVisual: true
});
Object.assign(globalThis, {
  window, document: window.document, XMLSerializer: window.XMLSerializer,
  Image: window.Image, IS_REACT_ACT_ENVIRONMENT: true
});
window.HTMLElement.prototype.scrollIntoView = () => {};

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.jsx')) return nextLoad(url, context);
    const loaded = nextLoad(url, { ...context, format: 'module' });
    const { code } = transformSync(loaded.source, {
      loader: 'jsx', jsx: 'automatic', format: 'esm',
      define: { 'import.meta.env.BASE_URL': '"./"' }
    });
    return { ...loaded, source: code };
  }
});

export { window };
