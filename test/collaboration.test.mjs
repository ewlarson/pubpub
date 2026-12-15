import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCollaborationGraph } from '../src/collaboration.js';

const publication = (id, title) => ({
  id,
  title,
  journal: 'Test Journal',
  year: 2026,
  url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`
});

test('collaboration edges retain the publications shared by each faculty pair', () => {
  const firstPublication = publication('1', 'Shared by all three faculty');
  const secondPublication = publication('2', 'Shared by two faculty');
  const graph = buildCollaborationGraph([
    {
      id: 'faculty-a',
      name: 'Faculty A',
      department: 'CTSI',
      filteredPublications: [firstPublication, secondPublication]
    },
    {
      id: 'faculty-b',
      name: 'Faculty B',
      department: 'CTSI',
      filteredPublications: [firstPublication, secondPublication]
    },
    {
      id: 'faculty-c',
      name: 'Faculty C',
      department: 'CTSI',
      filteredPublications: [firstPublication]
    }
  ]);

  assert.equal(new Set(graph.edges.flatMap(edge => edge.works)).size, 2);
  assert.equal(graph.edges.length, 3);

  const firstPair = graph.edges.find(
    (edge) => edge.id === 'faculty-a__faculty-b'
  );
  assert.deepEqual(
    firstPair.works.map((entry) => entry.id),
    ['1', '2']
  );
  assert.equal(firstPair.weight, firstPair.works.length);

  const otherPairs = graph.edges.filter((edge) => edge.id !== firstPair.id);
  assert.deepEqual(
    otherPairs.map((edge) => ({
      id: edge.id,
      publicationIds: edge.works.map((entry) => entry.id),
      weight: edge.weight
    })),
    [
      {
        id: 'faculty-a__faculty-c',
        publicationIds: ['1'],
        weight: 1
      },
      {
        id: 'faculty-b__faculty-c',
        publicationIds: ['1'],
        weight: 1
      }
    ]
  );
});

test('shared projects group award years and skip unidentified and solo grants', () => {
  const project = (coreNumber, year) => ({
    coreNumber, type: coreNumber.slice(0, 3),
    awards: [{ id: coreNumber + '-' + year, fiscalYear: year }]
  });
  const shared = project('R01HL123456', 2023);
  const other = project('R21CA123456', 2024);
  const unknown = project('Unknown', 2024);
  const members = [
    { id: 'b', name: 'Ben Allen', groupedGrants: [shared, other, unknown] },
    { id: 'a', name: 'Ada Ng', groupedGrants: [
      shared, { ...shared, awards: [...shared.awards, { id: 'renewal', fiscalYear: 2025 }] },
      other, unknown, project('R01HL654321', 2025)
    ] },
    { id: 'c', name: 'Eva Reed', groupedGrants: [other, unknown] }
  ];
  const graph = options => buildCollaborationGraph(members, { grants: true, ...options });
  const { edges } = graph();
  assert.equal(edges.length, 3);
  const pair = edges.find(edge => edge.id === 'a__b');
  assert.equal(pair.weight, 2);
  assert.deepEqual(pair.works[0].awards.map(award => award.fiscalYear), [2025, 2023]);
  assert.deepEqual(graph({ query: 'ben' }).edges.map(edge => edge.id), ['a__b', 'b__c']);
  assert.equal(graph({ query: 'renewal' }).edges[0].weight, 1);
  assert.equal(graph({ query: 'R01HL654321' }).edges.length, 0);
  assert.equal(graph({ grantTypes: ['R01'] }).edges.length, 1);
});
