import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { createElement } from 'react';
import { window } from './dashboard-dom.mjs';
import { datasets } from './fixtures/dashboard.mjs';
import { parseCsv } from '../scripts/scholars.mjs';

const { render, screen, fireEvent, cleanup, within, act } = await import('@testing-library/react/pure.js');
const { default: App } = await import('../src/App.jsx');

afterEach(cleanup);
after(() => window.close());

const fetchDataset = async url => Response.json(datasets[url.split('/').at(-1)]);

async function openDashboard(t, query = '', fetch = fetchDataset) {
  window.history.replaceState({}, '', '/pubpub/' + query);
  t.mock.method(globalThis, 'fetch', fetch);
  render(createElement(App));
  await screen.findByRole('tablist');
}

const tab = name => fireEvent.click(screen.getByRole('tab', { name }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = text => fireEvent.click(screen.getByText(text));
const row = name => within(screen.getByText(name).closest('tr'));
const metric = label => screen.getByText(label, { selector: 'span.label' }).nextElementSibling.textContent;
const names = () => screen.getAllByRole('row').slice(1).map(tr => tr.querySelector('.name').textContent);
const chart = label => screen.getByRole('img', { name: label });

test('publication filters, sort order and expanded records follow the visible results', async t => {
  await openDashboard(t);
  assert.equal(metric('Publications in view'), '6');
  assert.deepEqual(names(), ['Allen, Ben', 'Ng, Ada', 'Reed, Eva']);
  change('Sort by', 'count');
  assert.equal(names()[0], 'Ng, Ada');
  change('Sort by', 'latest');
  assert.equal(names()[0], 'Ng, Ada');
  change('Start year', '2024');
  change('End year', '2024');
  assert.equal(metric('Publications in view'), '2');
  fireEvent.click(row('Ng, Ada').getByTitle('Filter by K12'));
  assert.deepEqual(names(), ['Ng, Ada']);
  fireEvent.click(row('Ng, Ada').getByText('View list'));
  assert.equal(screen.getByLabelText('Open DOI 10.1234/follow').href, 'https://doi.org/10.1234/follow');
  assert.ok(screen.getByText('Follow-up study'));
  assert.equal(screen.queryByText('Community survey'), null);
  click('Hide list');
  change('Search', 'not a paper');
  assert.ok(screen.getByText('No results found'));
  click('Clear filters');
  assert.equal(metric('Publications in view'), '6');
  assert.equal(screen.getByLabelText('Start year').value, '2023');
});

test('trainee profiles carry over to trainee grants and clear when returning to faculty', async t => {
  await openDashboard(t);
  tab('Trainee Pubs');
  change('Search', 'outreach');
  assert.deepEqual(names(), ['Cruz, Kai']);
  assert.ok(screen.getByText('ORCID not listed'));
  click('Show page');
  assert.ok(screen.getByRole('heading', { name: 'Kai Cruz' }));
  assert.equal(metric('Funding start'), '07/01/2023');
  assert.equal(metric('Grant Awards'), '1');
  tab('Trainee Grants');
  assert.equal(window.location.search, '?tab=trainee-grants&faculty=t-kai');
  assert.match(screen.getByText('Download JSON').href, /trainee-grants\.json$/);
  assert.equal(metric('Grant projects in view'), '1');
  tab('Faculty Grants');
  assert.equal(window.location.search, '?tab=grants');
  assert.equal(screen.queryByText('Close profile'), null);
  assert.equal(screen.getByLabelText('Search').value, '');
  assert.equal(metric('Grant projects in view'), '3');
  tab('Faculty Pubs');
  assert.equal(window.location.search, '');
});

test('bookmarks resolve names and a copied profile link uses the stable ID', async t => {
  await openDashboard(t, '?tab=grants&faculty=Ada%20Ng');
  assert.equal(screen.getByLabelText('Search').value, 'Ada Ng');
  assert.ok(chart('Grant timeline for Ada Ng'));
  assert.ok(chart('Publication trend for Ada Ng'));
  const links = [];
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: async url => links.push(url) } }));
  await act(async () => fireEvent.click(screen.getByLabelText('Copy link for Ada Ng')));
  assert.deepEqual(links, ['https://example.org/pubpub/?tab=grants&faculty=ada']);
  assert.ok(screen.getByText('Copied'));
  click('Close profile');
  assert.equal(window.location.search, '?tab=grants');
  click('Clear filters');
  assert.equal(names().length, 3);
});

function captureDownloads(t) {
  const downloads = [];
  const blobs = new Map();
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:export-' + blobs.size;
    blobs.set(url, blob);
    return url;
  });
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () {
    downloads.push({ name: this.download, blob: blobs.get(this.href) });
  });
  return downloads;
}

async function downloadCsv(downloads, kind, filename) {
  click('Download ' + kind + ' CSV');
  const { name, blob } = downloads.pop();
  assert.equal(name, filename + '-2025-05-10.csv');
  const [headers, ...rows] = parseCsv(await blob.text());
  return rows.map(row => Object.fromEntries(headers.map((key, i) => [key, row[i]])));
}

test('filtered publication CSVs preserve quotes, year limits and trainee research topics', async t => {
  const downloads = captureDownloads(t);
  await openDashboard(t);
  change('Search', 'Ada Ng');
  change('End year', '2023');
  const [summary] = await downloadCsv(downloads, 'Summary', 'publications');
  assert.equal(summary.Publications, '1');
  assert.equal(summary['Filter: Year Max'], '2023');
  const [article] = await downloadCsv(downloads, 'Detailed', 'publications-detailed');
  assert.equal(article.Title, 'Access, "care" and trust');
  assert.equal(article['Author Position'], '1');
  tab('Trainee Pubs');
  const [trainee] = await downloadCsv(downloads, 'Summary', 't-scholar-publications');
  assert.equal(trainee.Scholar, 'Kai Cruz');
  assert.equal(trainee['Research Topic'], 'Rural outreach');
  const [paper] = await downloadCsv(downloads, 'Detailed', 't-scholar-publications-detailed');
  assert.equal(paper.Title, 'Community survey');
});

test('grant totals count shared awards once and CSVs group annual awards per investigator', async t => {
  const downloads = captureDownloads(t);
  await openDashboard(t, '?tab=grants');
  assert.equal(metric('Total awarded'), '$4,000');
  change('Sort by', 'amount');
  assert.deepEqual(names(), ['Ng, Ada', 'Allen, Ben', 'Reed, Eva']);
  change('Sort by', 'count');
  assert.equal(names()[0], 'Ng, Ada');
  fireEvent.click(row('Ng, Ada').getByText('View list'));
  assert.ok(screen.getByText(/2 awards.*\$3,500/));
  assert.equal(screen.getByText('5R01HL123456-02').href, 'https://example.org/5R01HL123456-02');
  click('Hide list');
  fireEvent.click(row('Ng, Ada').getByTitle('Filter by R21'));
  assert.deepEqual(names(), ['Ng, Ada']);
  fireEvent.click(row('Ng, Ada').getByTitle('Filter by R21'));
  fireEvent.click(row('Ng, Ada').getByTitle('Filter by K12'));
  const [summary] = await downloadCsv(downloads, 'Summary', 'grants');
  assert.equal(summary.Grants, '2');
  assert.equal(summary['Total Awarded'], '$4,000');
  const projects = await downloadCsv(downloads, 'Detailed', 'grants-detailed');
  assert.equal(projects.length, 2);
  const r01 = projects.find(project => project['Grant Type'] === 'R01');
  assert.equal(r01.Amount, '3500');
  assert.equal(r01['Fiscal Year'], '2023 | 2024');
  assert.equal(r01['Filter: Programs'], 'K12');
  tab('Trainee Grants');
  const [trainee] = await downloadCsv(downloads, 'Detailed', 'trainee-grants-detailed');
  assert.equal(trainee.Scholar, 'Kai Cruz');
  assert.equal(trainee['Funding Start'], '2023-07-01');
  assert.equal(trainee.Amount, '500');
  const [totals] = await downloadCsv(downloads, 'Summary', 'trainee-grants');
  assert.equal(totals['Total Awarded'], '$500');
});

// The same selections must be available by pointer and keyboard on each chart.
function inspectMark(label, name) {
  const svg = chart(label);
  const mark = within(svg).getByRole('button', { name });
  fireEvent.mouseEnter(mark);
  fireEvent.mouseMove(mark, { clientX: 30, clientY: 12 });
  assert.ok(svg.parentElement.querySelector('.chart-tooltip'));
  fireEvent.mouseLeave(svg.parentElement);
  fireEvent.focus(mark);
  assert.ok(svg.parentElement.querySelector('.chart-tooltip'));
  fireEvent.blur(mark);
  assert.equal(svg.parentElement.querySelector('.chart-tooltip'), null);
  return mark;
}

test('publication charts drill into year, program and authorship and reset hidden segments', async t => {
  await openDashboard(t);
  const year = inspectMark('Publication counts per year', /^2023:/);
  fireEvent.keyDown(year, { key: 'Enter' });
  assert.equal(screen.getByLabelText('Start year').value, '2023');
  assert.equal(screen.getByLabelText('End year').value, '2023');
  assert.ok(screen.getByText('Total publications: 3'));
  click('Clear');
  assert.equal(screen.queryByText('Year 2023'), null);
  click('Clear filters');
  const bar = inspectMark('Top programs by publication volume', /^KL2:/);
  fireEvent.keyDown(bar, { key: ' ' });
  assert.ok(screen.getByText('Faculty in program: 2'));
  assert.deepEqual(names(), ['Allen, Ben', 'Reed, Eva']);
  click('Clear filters');
  const slice = inspectMark('Authorship role distribution', /^First:/);
  fireEvent.keyDown(slice, { key: 'Enter' });
  assert.ok(screen.getByText('First authorship'));
  assert.ok(screen.getByText('Publications: 2'));
  for (const toggle of screen.getAllByTitle('Toggle segment')) fireEvent.click(toggle);
  assert.equal(screen.queryByText('First authorship'), null);
  assert.ok(screen.getByText(/All segments hidden/));
  click('Clear filters');
  assert.ok(chart('Authorship role distribution'));
});

test('grant charts break down fiscal years, expand Other and open the selected investigator', async t => {
  await openDashboard(t, '?tab=grants');
  fireEvent.click(inspectMark('Grant totals by fiscal year', /^2024:/));
  assert.ok(screen.getByText('Fiscal year 2024'));
  assert.ok(screen.getByText('Awards counted: 2'));
  click('Clear');
  fireEvent.click(inspectMark('Grant type distribution', /^Other:/));
  assert.deepEqual(names(), ['Reed, Eva']);
  assert.ok(screen.getByText('Other grants'));
  assert.ok(screen.getByTitle('Filter by F32'));
  assert.equal(metric('Total awarded'), '—');
  fireEvent.click(screen.getByRole('button', { name: /^Other / }));
  assert.equal(screen.queryByText('Other grants'), null);
  click('Clear filters');
  fireEvent.click(inspectMark('Top funded faculty', /^Ada Ng:/));
  assert.equal(screen.getByLabelText('Search').value, 'Ada Ng');
  assert.ok(screen.getByText(/Top awards: R01HL123456/));
  assert.ok(screen.getByText('Hide list'));
});

test('collaboration graph opens shared papers and exports only pairs meeting the threshold', async t => {
  const downloads = captureDownloads(t);
  await openDashboard(t, '?tab=collaboration');
  assert.equal(screen.queryByText('Network graph'), null);
  click('Show network graph');
  const node = inspectMark('Co-authorship network of CTSI faculty', /^Ada Ng: 2 shared publications/);
  fireEvent.keyDown(node, { key: 'Enter' });
  assert.ok(screen.getByText('Selected faculty'));
  fireEvent.click(screen.getByRole('button', { name: /Ben Allen 2 shared/ }));
  assert.equal(screen.getByText('Follow-up study').href, 'https://doi.org/10.1234/follow');
  click('Back');
  click('Clear');
  fireEvent.click(screen.getByRole('button', { name: 'View all 3 co-authorship pairs' }));
  assert.ok(screen.getByText('All co-authorships (3)'));
  fireEvent.click(screen.getByRole('button', { name: /Ada Ng × Eva Reed/ }));
  assert.ok(screen.getByText('Back'));
  change('Minimum shared publications', '2');
  assert.equal(screen.queryByText('Back'), null);
  assert.ok(screen.getByText('All co-authorships (1)'));
  const pairs = await downloadCsv(downloads, 'Collaboration', 'collaboration');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]['Shared Publications'], '2');
  assert.equal(pairs[0]['Filter: Min Shared'], '2');
  change('Search', 'Community survey');
  assert.ok(screen.getByText(/No co-authorship pairs/));
});

test('grant collaborations show shared projects, link awards and export the selected pairs', async t => {
  const downloads = captureDownloads(t);
  await openDashboard(t, '?tab=collaboration');
  assert.equal(metric('Shared publications'), '2');
  change('Minimum shared publications', '2');
  fireEvent.click(screen.getByRole('button', { name: /Ada Ng × Ben Allen/ }));
  click('Grants');
  assert.equal(window.location.search, '?tab=collaboration&source=grants');
  assert.equal(screen.queryByText('Back'), null);
  assert.equal(screen.queryByText('Show network graph'), null);
  assert.equal(screen.queryByLabelText('Start year'), null);
  assert.equal(screen.queryByLabelText('Minimum shared grant projects'), null);
  assert.equal(metric('Shared grant projects'), '1');
  assert.equal(metric('Collaborating faculty'), '2');
  assert.match(screen.getByText('Download JSON').href, /data\/grants\.json$/);
  change('Search', 'ada');
  fireEvent.click(screen.getByRole('button', { name: /Ada Ng × Ben Allen 1 shared grant project/ }));
  assert.ok(screen.getByText('Clinical outcomes'));
  assert.ok(screen.getByText('R01HL123456'));
  assert.equal(screen.getByText('5R01HL123456-02').href, 'https://example.org/5R01HL123456-02');
  assert.equal(screen.queryByText('1R21CA777777-01'), null);
  const pairs = await downloadCsv(downloads, 'Collaboration', 'grant-collaboration');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]['Shared Grant Projects'], '1');
  assert.equal(pairs[0]['Project Numbers'], 'R01HL123456');
  assert.equal(pairs[0]['Filter: Search'], 'ada');
  assert.equal(pairs[0]['Filter: Year Min'], undefined);
  click('Back');
  change('Search', 'R21CA777777');
  assert.ok(screen.getByText(/No grant pairs/));
  click('Publications');
  assert.equal(window.location.search, '?tab=collaboration');
  assert.equal(metric('Shared publications'), '2');
  change('Search', 'Ada Ng');
  assert.equal(metric('Co-authorship pairs'), '2');
  change('Search', 'Follow-up study');
  assert.equal(metric('Shared publications'), '1');
});

test('a grant collaboration bookmark uses the faculty grant dataset', async t => {
  await openDashboard(t, '?tab=collaboration&source=grants');
  assert.equal(metric('Shared grant projects'), '1');
  tab('Faculty Pubs');
  assert.equal(window.location.search, '');
  assert.ok(screen.getByText(/each KAP, K12, or K-R01 scholar’s funding start date/));
});

test('a missing trainee dataset identifies the failed file', async t => {
  window.history.replaceState({}, '', '?tab=trainee-grants');
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('trainee-grants.json')
    ? new Response(null, { status: 404 })
    : fetchDataset(url));
  render(createElement(App));
  assert.ok(screen.getByText(/Loading grants data/));
  assert.ok(await screen.findByText('We could not load the dataset.'));
  assert.ok(screen.getByText('public/data/trainee-grants.json'));
  assert.equal(errors.mock.calls[0].arguments[0].message, 'missing');
});

test('a failed background refresh preserves the table until a later refresh succeeds', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  let response;
  await openDashboard(t, '', async url => url.endsWith('publications.json') && response
    ? response
    : fetchDataset(url));
  response = new Response(null, { status: 503 });
  await act(async () => fireEvent.focus(window));
  assert.match(errors.mock.calls[0].arguments[0].message, /503/);
  assert.equal(metric('Publications in view'), '6');
  response = Response.json({ faculty: [] });
  await act(async () => fireEvent.focus(window));
  assert.ok(await screen.findByText('No results found'));
  assert.equal(metric('Publications in view'), '0');
  assert.ok(screen.getAllByTitle('Download as SVG').every(button => button.disabled));
  click('Clear filters');
  assert.equal(screen.getByLabelText('Start year').value, '');
});

test('chart downloads serialize the selected SVG and scale the PNG canvas to twice its size', async t => {
  const downloads = captureDownloads(t);
  // jsdom has no image decoder or raster canvas. Exercise the app's download
  // code and check the dimensions and drawing calls at that boundary.
  const context = { scale: t.mock.fn(), fillRect: t.mock.fn(), drawImage: t.mock.fn() };
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => context);
  t.mock.method(window.HTMLCanvasElement.prototype, 'toBlob', function (callback, type) {
    assert.equal(type, 'image/png');
    const [, x, y, width, height] = context.drawImage.mock.calls.at(-1).arguments;
    assert.deepEqual([x, y, width * 2, height * 2], [0, 0, this.width, this.height]);
    callback(new Blob(['encoded'], { type }));
  });
  await openDashboard(t);
  t.mock.setter(window.HTMLImageElement.prototype, 'src', function () { this.onload(); });

  async function exportChart(label, expected) {
    const svg = chart(label);
    const card = within(svg.closest('article'));
    fireEvent.click(card.getByText('SVG'));
    const file = downloads.pop();
    assert.equal(file.name, expected + '-2025-05-10.svg');
    const parsed = new window.DOMParser().parseFromString(await file.blob.text(), 'image/svg+xml');
    assert.equal(parsed.documentElement.getAttribute('aria-label'), label);
    fireEvent.click(card.getByText('PNG'));
    const png = downloads.pop();
    assert.equal(png.name, expected + '-2025-05-10.png');
    assert.equal(png.blob.type, 'image/png');
    assert.deepEqual(context.scale.mock.calls.at(-1).arguments, [2, 2]);
  }

  await exportChart('Publication counts per year', 'publication-pulse');
  await exportChart('Top programs by publication volume', 'program-spotlight');
  await exportChart('Authorship role distribution', 'authorship-mix');
  fireEvent.click(row('Ng, Ada').getByText('Show page'));
  await exportChart('Publication trend for Ada Ng', 'ada-publication-trend');
  await exportChart('Grant timeline for Ada Ng', 'ada-grant-timeline');
  await exportChart('Grant type mix for Ada Ng', 'ada-grant-types');
  await exportChart('Program start years for Ada Ng', 'ada-program-starts');
  click('Close profile');
  tab('Faculty Grants');
  await exportChart('Grant totals by fiscal year', 'funding-runway');
  await exportChart('Grant type distribution', 'grant-type-mix');
  await exportChart('Top funded faculty', 'top-funded-faculty');
  tab('Trainee Grants');
  await exportChart('Top funded trainees', 'top-funded-trainees');
  tab('Collaboration');
  click('Show network graph');
  await exportChart('Co-authorship network of CTSI faculty', 'collaboration-network');
});
