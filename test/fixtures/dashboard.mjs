const person = (id, name, program, startDate = '2021-08-01') => ({
  id, name, department: 'Clinical Research', programs: [program],
  programAssociations: [{ program, startDate }]
});

const ada = { ...person('ada', 'Ada Ng', 'K12'), orcid: '0000-0002-1825-0097' };
const ben = person('ben', 'Ben Allen', 'KL2');
const eva = person('eva', 'Eva Reed', 'KL2');
const trainee = {
  ...person('t-kai', 'Kai Cruz', 'TL1', '2023-07-01'),
  projectTitle: 'Rural outreach'
};

const shared = {
  id: '101', title: 'Access, "care" and trust', journal: 'Health', year: 2023,
  url: 'https://pubmed.ncbi.nlm.nih.gov/101/', doi: '10.1234/care',
  authorship: { position: 0, total: 3, isFirst: true }
};
const followUp = {
  id: '102', title: 'Follow-up study', year: 2024, journal: 'Practice',
  doi: '10.1234/follow', authorship: { position: 1, total: 2, isLast: true }
};
const solo = {
  id: '103', title: 'Community survey', year: 2025, journal: 'Health',
  authorship: { position: 0, total: 1, isFirst: true, isLast: true }
};

const award = (id, fiscalYear, amount) => ({
  id, fiscalYear, amount, title: 'Clinical outcomes', role: 'PI',
  startDate: '2023-08-01', endDate: '2026-07-31', url: 'https://example.org/' + id
});
const first = award('1R01HL123456-01', 2023, 1000);
const second = award('5R01HL123456-02', 2024, 2500);
const pilot = award('1R21CA777777-01', 2024, 500);

const dataset = faculty => ({ updated: '2025-05-10', source: 'Test data', faculty });
export const datasets = {
  'publications.json': dataset([
    { ...ada, publications: [shared, followUp, solo] },
    { ...ben, publications: [
      { ...shared, authorship: { position: 1, total: 3 } },
      { ...followUp, authorship: { position: 0, total: 2, isFirst: true } }
    ] },
    { ...eva, publications: [{ ...shared, authorship: null }] }
  ]),
  'grants.json': dataset([
    { ...ada, grants: [first, second, pilot] },
    { ...ben, grants: [first] },
    { ...eva, grants: [award('1F32HL222222-01', 2025, null)] }
  ]),
  'scholars.json': dataset([{ ...trainee, publications: [solo] }]),
  'trainee-grants.json': dataset([{ ...trainee, grants: [pilot] }])
};
