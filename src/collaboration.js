export const getPublicationKey = (publication) =>
  publication?.id || publication?.doi || publication?.title || '';

// Each person contributes at most once to a work, even when their grant
// includes multiple annual awards. Only identified projects can connect people.
export const buildCollaborationGraph = (
  members, { grants = false, query = '', grantTypes = [] } = {}
) => {
  const works = new Map();
  const nodes = new Map();
  const needle = query.trim().toLowerCase();
  const matches = fields => !needle || fields.some(field => String(field ?? '').toLowerCase().includes(needle));

  for (const member of members) {
    const records = grants ? member.groupedGrants : member.filteredPublications;
    const keys = new Set();
    for (const record of records) {
      const key = grants ? record.coreNumber : getPublicationKey(record);
      if (!key || (grants && key === 'Unknown')) continue;
      if (grants && grantTypes.length && !grantTypes.includes(record.type || 'Other')) continue;
      keys.add(key);
      if (!works.has(key)) {
        works.set(key, { people: new Set(), record, awards: grants ? new Map() : null });
      }
      const work = works.get(key);
      work.people.add(member.id);
      if (grants) {
        for (const award of record.awards) {
          const awardKey = award.id || award.url;
          if (awardKey) work.awards.set(awardKey, award);
        }
      }
    }
    nodes.set(member.id, {
      id: member.id,
      name: member.name,
      department: member.department,
      workCount: keys.size,
      matchesQuery: matches([
        member.name,
        member.lastName && member.foreName ? `${member.lastName}, ${member.foreName}` : '',
        member.department,
        ...(member.programs || [])
      ])
    });
  }

  const edges = new Map();
  for (const [key, { people, record, awards }] of works) {
    if (people.size < 2) continue;
    const ids = [...people].sort();
    const work = grants
      ? { coreNumber: key, awards: [...awards.values()].sort((a, b) => (b.fiscalYear || 0) - (a.fiscalYear || 0)) }
      : record;
    const workMatches = grants
      ? matches([key, ...work.awards.flatMap(award => [award.title, award.id])])
      : matches([record.title, record.journal]);
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const source = ids[i];
        const target = ids[j];
        if (!workMatches && !nodes.get(source).matchesQuery && !nodes.get(target).matchesQuery) continue;
        const id = `${source}__${target}`;
        if (!edges.has(id)) edges.set(id, { id, source, target, works: [] });
        edges.get(id).works.push(work);
      }
    }
  }
  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()].map(edge => ({ ...edge, weight: edge.works.length }))
  };
};
