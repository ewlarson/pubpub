import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseScholarsCsv } from '../scripts/scholars.mjs';
import { buildTraineeRecord, traineeFiscalYears } from '../scripts/trainee-grants.mjs';

const csv = [
  'First Name,Last Name,Program,Funding Start Date,Funding End Date,ORCID,Additional Grant Organizations',
  'Test,Scholar,TL1,2020-07-01,2021-06-30,,Other University'
].join('\n');
const [person] = parseScholarsCsv(csv, { forGrants: true }).scholars;
const today = new Date(2024, 9, 1);

test('trainee grant searches include missing ORCIDs and the October fiscal year rollover', () => {
  assert.equal(parseScholarsCsv(csv).scholars.length, 0);
  assert.equal(person.id, 't-scholar-test-scholar');
  assert.deepEqual(traineeFiscalYears(person.startDate, today), [2020, 2021, 2022, 2023, 2024, 2025]);
});

test('requires a matching PI and institution or anchored profile, with inclusive project dates', () => {
  const project = (id, start, org = 'University of Minnesota', profile = 1, first = 'TEST') => ({
    project_num: id, project_start_date: start, organization: { org_name: org },
    award_amount: null, fiscal_year: 2021,
    principal_investigators: [{ first_name: first, last_name: 'Scholar', profile_id: profile }]
  });
  const record = buildTraineeRecord(person, [
    project('before', '2020-06-30'), project('missing', null), project('future', '2024-10-02'),
    project('namesake', '2021-07-01', 'Elsewhere', 2),
    project('partial', '2021-07-01', 'Other University', 3, 'T'),
    project('moved', '2024-10-01', 'Elsewhere'),
    project('start', '2020-07-01T00:00:00', 'Other University'),
    project('start', '2020-07-01')
  ], today);
  assert.deepEqual(record.grants.map(g => g.id), ['moved', 'start']);
  assert.equal(record.grants[0].amount, null);
  assert.equal(record.grants[0].role, 'PI');
});

test('trainee JSON matches the roster and preserves the funding cutoff', async () => {
  const roster = await readFile(new URL('../data/CTSI T Scholars - TRDP TL1 T32.csv', import.meta.url), 'utf8');
  const { scholars } = parseScholarsCsv(roster, { forGrants: true });
  const { faculty } = JSON.parse(await readFile(new URL('../public/data/trainee-grants.json', import.meta.url)));
  assert.deepEqual(faculty.map(p => p.id), scholars.map(p => p.id));
  assert.equal(new Set(faculty.map(p => p.id)).size, faculty.length);
  for (const member of faculty) {
    assert.ok(member.grants.every(g => g.startDate >= member.programAssociations[0].startDate));
  }
});

test('trainee build follows RePORTER pagination, filters by start date and skips future searches', async t => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'trainee-grants-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(path.join(cwd, 'data'));
  await mkdir(path.join(cwd, 'public/data'), { recursive: true });
  await writeFile(path.join(cwd, 'data/CTSI T Scholars - TRDP TL1 T32.csv'), [
    csv,
    'Future,Scholar,T32,2099-07-01,,,',
    'Missing,Date,T32,,,,'
  ].join('\n'));

  const mock = path.join(cwd, 'reporter.mjs');
  await writeFile(mock, `
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (_, { body }) => {
      const { criteria, offset } = JSON.parse(body);
      appendFileSync('requests.jsonl', JSON.stringify([criteria.pi_names[0].first_name,
        criteria.fiscal_years[0], offset]) + '\\n');
      return Response.json({ meta: { total: 2 }, results: [{
        project_num: offset ? 'eligible' : 'early',
        project_start_date: offset ? '2020-07-01' : '2020-06-30',
        principal_investigators: [{ first_name: 'Test', last_name: 'Scholar', is_contact_pi: true }],
        organization: { org_name: 'Other University' }
      }] });
    };
  `);
  const build = fileURLToPath(new URL('../scripts/build-trainee-grants.mjs', import.meta.url));
  const { stderr } = await promisify(execFile)(process.execPath, ['--import', mock, build], {
    cwd, env: { ...process.env, REPORTER_PAGE_LIMIT: '1', REPORTER_DELAY_MS: '0' }
  });
  assert.match(stderr, /missing or invalid funding start date/);
  const requests = await readFile(path.join(cwd, 'requests.jsonl'), 'utf8');
  assert.deepEqual(requests.trim().split('\n').map(JSON.parse), [['Test', 2020, 0], ['Test', 2020, 1]]);
  const { faculty } = JSON.parse(await readFile(path.join(cwd, 'public/data/trainee-grants.json')));
  assert.deepEqual(faculty.map(member => member.name), ['Test Scholar', 'Future Scholar']);
  assert.deepEqual(faculty[0].grants.map(g => [g.id, g.role]), [['eligible', 'Contact PI']]);
  assert.deepEqual(faculty[1].grants, []);
});
