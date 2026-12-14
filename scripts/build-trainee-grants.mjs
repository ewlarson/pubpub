import { readFile, writeFile } from 'node:fs/promises';
import { fetchProjectsForPerson, REQUEST_DELAY_MS, sleep } from './reporter.mjs';
import { parseScholarsCsv } from './scholars.mjs';
import { buildTraineeRecord, traineeFiscalYears } from './trainee-grants.mjs';

const csv = await readFile('data/CTSI T Scholars - TRDP TL1 T32.csv', 'utf8');
const { scholars, skipped } = parseScholarsCsv(csv, { requireOrcid: false });
for (const entry of skipped) console.warn('Skipping trainee', entry);
const today = new Date();
const faculty = [];
for (const person of scholars) {
  const fiscalYears = traineeFiscalYears(person.startDate, today);
  console.log('Searching NIH RePORTER for', person.name);
  const { results } = person.startDate <= today
    ? await fetchProjectsForPerson(person, { fiscalYears })
    : { results: [] };
  faculty.push(buildTraineeRecord(person, results, today));
  await sleep(REQUEST_DELAY_MS);
}

const updatedAt = new Date().toISOString();
const data = { updated: updatedAt.slice(0, 10), updatedAt, source: 'NIH RePORTER API', faculty };
await writeFile('public/data/trainee-grants.json', JSON.stringify(data, null, 2) + '\n');
