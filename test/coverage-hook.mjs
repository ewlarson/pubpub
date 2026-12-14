import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';

const work = process.env.PUBPUB_COVERAGE_DIR;
const sources = JSON.parse(readFileSync(path.join(work, 'sources.json'), 'utf8'));

// Keep the original module URLs so relative imports and data paths still work.
registerHooks({
  load(url, context, nextLoad) {
    if (!sources[url]) return nextLoad(url, context);
    return { format: 'module', shortCircuit: true, source: readFileSync(sources[url], 'utf8') };
  }
});

process.on('exit', () => {
  if (globalThis.__coverage__) {
    writeFileSync(path.join(work, `hits-${process.pid}.json`), JSON.stringify(globalThis.__coverage__));
  }
});
