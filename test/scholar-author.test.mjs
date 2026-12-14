import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { findScholarAuthor } from '../scripts/scholar-author.mjs';
import { buildScholarQuery, parseScholarsCsv } from '../scripts/scholars.mjs';
import { fetchPmids } from '../scripts/pubmed.mjs';

const orcid = '0000-0002-1825-0097';
const scholar = {
  foreName: 'Ada', lastName: 'Lovelace', orcid, signatureTerms: ['Example University'],
  startDate: new Date(2020, 6, 1), endDate: new Date(2025, 0, 1)
};
const author = {
  ForeName: 'Ada M', LastName: 'LOVELACE',
  AffiliationInfo: [{ Affiliation: 'Other' }, { Affiliation: { '#text': 'Math, Example University, USA' } }]
};

test('a valid ORCID takes priority over a different author matching by name and affiliation', () => {
  const exact = { Identifier: [{ '@_Source': 'ORCID', '#text': 'https://orcid.org/' + orcid }] };
  assert.equal(findScholarAuthor([author, exact], scholar), 1);
  assert.equal(findScholarAuthor([exact], { ...scholar, signatureTerms: [] }), 0);
  assert.equal(findScholarAuthor([{ ...author, Identifier: '0000-0001-5109-3700' }], scholar), -1);
});

test('requires the full name and a complete signature term on the same author', () => {
  assert.equal(findScholarAuthor([author], scholar), 0);
  assert.equal(findScholarAuthor([author], { ...scholar, orcid: '' }), 0);
  for (const changes of [
    { ForeName: 'A' }, { ForeName: 'Adaline' }, { LastName: 'Lovelaces' },
    { ForeName: undefined, Initials: 'AM' }, { AffiliationInfo: undefined },
    { AffiliationInfo: { Affiliation: 'OtherExample University' } }
  ]) {
    const authors = [{ ...author, ...changes }, { ...author, ForeName: 'Jane' }];
    assert.equal(findScholarAuthor(authors, scholar), -1);
    assert.equal(findScholarAuthor(authors, { ...scholar, orcid: '' }), -1);
  }
});

test('email signatures compare whole addresses, including lowercase SHA-256 digests', () => {
  const email = 'ada@example.org';
  const hash = 'sha256:' + createHash('sha256').update(email).digest('hex');
  const makeAuthor = address => ({ ...author, AffiliationInfo: { Affiliation: 'Contact: ' + address + '.' } });
  for (const term of [hash, email]) {
    const person = { ...scholar, signatureTerms: [term] };
    assert.equal(findScholarAuthor([makeAuthor('Ada@Example.org')], person), 0);
    assert.equal(findScholarAuthor([makeAuthor('other' + email)], person), -1);
    assert.equal(findScholarAuthor([makeAuthor(email + '.test')], person), -1);
  }
});

test('ORCID and name candidates share one date window, keeping signature terms local', () => {
  assert.equal(buildScholarQuery(scholar),
    '(0000-0002-1825-0097[auid] OR "Lovelace Ada*"[fau]) AND ("2020/07/01"[pdat] : "2025/01/01"[pdat])');
  const { scholars, skipped } = parseScholarsCsv([
    'First Name,Last Name,Program,Funding Start Date,ORCID,signature_terms',
    'Ada,Lovelace,TL1,2020-07-01,,ada@example.org',
    'Ada,Lovelace,TL1,,,Example University',
    'Ada,Lovelace,TL1,2020-07-01,invalid,'
  ].join('\n'));
  assert.equal(scholars.length, 1);
  assert.equal(skipped.length, 2);
  assert.equal(buildScholarQuery({ ...scholars[0], endDate: scholar.endDate }),
    '"Lovelace Ada*"[fau] AND ("2020/07/01"[pdat] : "2025/01/01"[pdat])');
});

test('complete searches return more than 500 IDs and fail on truncation', async (t) => {
  const ids = Array.from({ length: 501 }, (_, index) => String(index + 1));
  let count = ids.length;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).searchParams.get('retmax'), '9999');
    return Response.json({ esearchresult: { count: String(count), idlist: ids } });
  });
  const search = () => fetchPmids('term', '', '', '', { requireComplete: true });
  assert.deepEqual(await search(), ids);
  count++;
  await assert.rejects(search, /Incomplete PubMed search/);
});

test('a refresh without an ORCID keeps only unique, eligible papers with same-author evidence', async t => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'trainee-match-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(path.join(cwd, 'data'));
  await mkdir(path.join(cwd, 'public/data'), { recursive: true });
  await writeFile(path.join(cwd, 'data/CTSI T Scholars - TRDP TL1 T32.csv'), [
    'First Name,Last Name,Program,Funding Start Date,Funding End Date,ORCID,signature_terms',
    'Ada,Lovelace,TL1,2020-07-01,2021-06-30,,Example University'
  ].join('\n'));

  const paper = (id, month, institution) => `
    <PubmedArticle><MedlineCitation><PMID>${id}</PMID><Article>
      <ArticleDate><Year>2020</Year><Month>${month}</Month><Day>1</Day></ArticleDate>
      <AuthorList>
        <Author><ForeName>Other</ForeName><LastName>Writer</LastName>
          <AffiliationInfo><Affiliation>Example University</Affiliation></AffiliationInfo></Author>
        <Author><ForeName>Ada</ForeName><LastName>Lovelace</LastName>
          <AffiliationInfo><Affiliation>${institution}</Affiliation></AffiliationInfo></Author>
      </AuthorList>
    </Article></MedlineCitation></PubmedArticle>`;
  const xml = '<PubmedArticleSet>' + paper(1, 6, 'Example University') +
    paper(2, 7, 'Example University') + paper(3, 8, 'Elsewhere') + '</PubmedArticleSet>';
  const mock = path.join(cwd, 'mock.mjs');
  await writeFile(mock, `
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.pathname.endsWith('esearch.fcgi'))
        return Response.json({ esearchresult: { idlist: ['1', '2', '2', '3'], count: '4' } });
      if (url.pathname.endsWith('efetch.fcgi')) return new Response(${JSON.stringify(xml)});
      const uids = url.searchParams.get('id').split(',');
      return Response.json({ result: { uids, ...Object.fromEntries(uids.map(uid => [uid, { uid }])) } });
    };
  `);
  const build = fileURLToPath(new URL('../scripts/build-scholars.mjs', import.meta.url));
  await promisify(execFile)(process.execPath, ['--import', mock, build], { cwd });
  const { faculty: [person] } = JSON.parse(await readFile(path.join(cwd, 'public/data/scholars.json')));
  assert.deepEqual(person.publications.map(p => p.id), ['2']);
  assert.equal(person.publications[0].authorship.position, 1);
  assert.equal(person.authorCounts.last, 1);
  assert.deepEqual(person.signals.positive.topCoauthors, [{ name: 'Other Writer', count: 1 }]);
});
