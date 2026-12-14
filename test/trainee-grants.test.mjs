import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { parseScholarsCsv } from '../scripts/scholars.mjs';
import { buildTraineeRecord, traineeFiscalYears } from '../scripts/trainee-grants.mjs';

const csv = [
  'First Name,Last Name,Program,Funding Start Date,Funding End Date,ORCID,Additional Grant Organizations',
  'Test,Scholar,TL1,2020-07-01,2021-06-30,,Other University'
].join('\n');
const [person] = parseScholarsCsv(csv, { requireOrcid: false }).scholars;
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
  const { scholars } = parseScholarsCsv(roster, { requireOrcid: false });
  const { faculty } = JSON.parse(await readFile(new URL('../public/data/trainee-grants.json', import.meta.url)));
  assert.deepEqual(faculty.map(p => p.id), scholars.map(p => p.id));
  assert.equal(new Set(faculty.map(p => p.id)).size, faculty.length);
  for (const member of faculty) {
    assert.ok(member.grants.every(g => g.startDate >= member.programAssociations[0].startDate));
  }
});
