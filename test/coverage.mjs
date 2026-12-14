import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import instrument from 'istanbul-lib-instrument';
import coverage from 'istanbul-lib-coverage';
import report from 'istanbul-lib-report';
import reports from 'istanbul-reports';

const work = mkdtempSync(path.join(tmpdir(), 'pubpub-coverage-'));
const minimumLines = 80;

try {
  // Instrument the original sources before JSX compilation. Seed every file so
  // modules the tests never import still count toward the project total.
  const map = coverage.createCoverageMap({});
  const instrumenter = instrument.createInstrumenter({
    esModules: true,
    compact: false,
    parserPlugins: ['jsx', 'importMeta', 'topLevelAwait']
  });
  const sources = {};
  for (const name of globSync('{src,scripts}/**/*.{js,mjs,jsx}')) {
    const file = path.resolve(name);
    const copy = path.join(work, Object.keys(sources).length + '.js');
    writeFileSync(copy, instrumenter.instrumentSync(readFileSync(file, 'utf8'), file));
    sources[pathToFileURL(file).href] = copy;
    map.addFileCoverage(instrumenter.lastFileCoverage());
  }
  writeFileSync(path.join(work, 'sources.json'), JSON.stringify(sources));

  // NODE_OPTIONS propagates to the CLI builds launched by integration tests.
  const hook = new URL('./coverage-hook.mjs', import.meta.url);
  const result = spawnSync(process.execPath, ['--test', ...globSync('test/*.test.mjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PUBPUB_COVERAGE_DIR: work,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + hook.href].filter(Boolean).join(' ')
    }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;

  for (const file of globSync('hits-*.json', { cwd: work })) {
    map.merge(JSON.parse(readFileSync(path.join(work, file), 'utf8')));
  }
  const context = report.createContext({ dir: 'coverage', coverageMap: map });
  for (const type of ['text', 'text-summary', 'html', 'json-summary', 'lcovonly']) {
    reports.create(type).execute(context);
  }
  const { lines } = map.getCoverageSummary();
  if (!lines.total || lines.pct < minimumLines) {
    console.error(`Overall line coverage ${lines.pct}% is below ${minimumLines}%`);
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
