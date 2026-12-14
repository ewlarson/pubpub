import {
  fetchProjectsWithOrgFallback,
  filterProjectsByStartDate,
  mapGrants,
  REQUEST_DELAY_MS,
  sleep
} from './reporter.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  getFacultySignatureTerms,
  initDb,
  remapFacultyIdReferences,
  replaceFacultyGrants,
  upsertCanonicalFaculty
} from './db.mjs';

const CSV_PATH = path.resolve('data', 'CTSI Faculty - Sheet1.csv');
const OUTPUT_PATH = path.resolve('public', 'data', 'grants.json');
const DEFAULT_AFFILIATION = process.env.REPORTER_DEFAULT_ORG || 'University of Minnesota';
const ORG_NAMES_OVERRIDE = process.env.REPORTER_ORG_NAMES || '';
const EXTRA_ORG_NAMES_OVERRIDE =
  process.env.REPORTER_EXTRA_ORG_NAMES || 'MINNEAPOLIS VA MEDICAL CENTER';
const FISCAL_YEARS_OVERRIDE = process.env.REPORTER_FISCAL_YEARS || '';
const parseList = (value) =>
  String(value || '')
    .split(/[|,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);

const parseYearList = (value) =>
  parseList(value)
    .map((entry) => Number(entry))
    .filter((entry) => Number.isFinite(entry));

const EXTRA_ORG_NAMES = parseList(EXTRA_ORG_NAMES_OVERRIDE);

const toSlug = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        field += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      row.push(field);
      field = '';
      continue;
    }

    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }

    field += char;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};

const parseSignatureTerms = (value) =>
  String(value || '')
    .split('|')
    .map((entry) => entry.trim())
    .filter(Boolean);

const parseStartDate = (value) => {
  if (!value) {
    return null;
  }
  const parts = String(value).trim().split('/');
  if (parts.length !== 3) {
    return null;
  }
  const [month, day, year] = parts.map((part) => Number(part));
  if (!month || !day || !year) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
};

const isEmail = (value) => String(value || '').includes('@');

const buildOrgNames = (signatureTerms) => {
  const orgs = signatureTerms.filter((term) => !isEmail(term));
  if (
    DEFAULT_AFFILIATION &&
    !orgs.some(
      (term) => term.toLowerCase() === DEFAULT_AFFILIATION.toLowerCase()
    )
  ) {
    orgs.push(DEFAULT_AFFILIATION);
  }
  EXTRA_ORG_NAMES.forEach((term) => {
    if (!orgs.some((entry) => entry.toLowerCase() === term.toLowerCase())) {
      orgs.push(term);
    }
  });
  return orgs;
};

const parseFaculty = (rows) => {
  const [headerRow, ...body] = rows;
  const headers = headerRow.map((header) => header.trim());
  const records = body
    .map((row) =>
      headers.reduce((acc, header, index) => {
        acc[header] = (row[index] ?? '').trim();
        return acc;
      }, {})
    )
    .filter((record) => record.fore_name || record.last_name);

  const facultyMap = new Map();

  records.forEach((record) => {
    const idBase = record.person_id || `${record.fore_name}-${record.last_name}-${record.email}`;
    const key = toSlug(idBase);

    if (!facultyMap.has(key)) {
      facultyMap.set(key, {
        id: key,
        foreName: record.fore_name,
        lastName: record.last_name,
        orcid: record.orcid,
        email: record.email,
        signatureTerms: new Set(),
        programs: new Set(),
        programAssociations: new Map(),
        startDate: null
      });
    }

    const person = facultyMap.get(key);
    parseSignatureTerms(record.signature_terms).forEach((term) =>
      person.signatureTerms.add(term)
    );
    const startDate = parseStartDate(record['start date']);
    if (record['program']) {
      person.programs.add(record['program']);
      const associationKey = `${record['program']}::${startDate?.toISOString() || ''}`;
      person.programAssociations.set(associationKey, {
        program: record['program'],
        startDate
      });
    }
    if (startDate && (!person.startDate || startDate < person.startDate)) {
      person.startDate = startDate;
    }
  });

  return Array.from(facultyMap.values()).map((person) => {
    const signatureTerms = Array.from(person.signatureTerms);
    const orgNames = buildOrgNames(signatureTerms);

    return {
      id: person.id,
      name: `${person.foreName} ${person.lastName}`.trim(),
      foreName: person.foreName,
      lastName: person.lastName,
      orcid: person.orcid || '',
      department: DEFAULT_AFFILIATION,
      email: person.email || '',
      signatureTerms,
      programs: Array.from(person.programs),
      programAssociations: Array.from(person.programAssociations.values()),
      orgNames,
      startDate: person.startDate
    };
  });
};

const getProgramAssociationsForFaculty = (db, facultyId) =>
  db
    .prepare(
      `
      SELECT program, start_date AS startDate
      FROM faculty_programs
      WHERE faculty_id = ?
      ORDER BY program ASC, start_date ASC
    `
    )
    .all(facultyId)
    .map((row) => ({
      program: row.program,
      startDate: row.startDate || ''
    }));

const canonicalizeFaculty = (db, faculty) => {
  const merged = new Map();

  for (const person of faculty) {
    const canonicalId = upsertCanonicalFaculty(db, person, {
      source: 'grants_build',
      legacySlug: person.id
    });
    remapFacultyIdReferences(db, person.id, canonicalId);

    if (!merged.has(canonicalId)) {
      merged.set(canonicalId, {
        ...person,
        id: canonicalId,
        signatureTerms: new Set([
          ...(person.signatureTerms || []),
          ...getFacultySignatureTerms(db, canonicalId)
        ]),
        programs: new Set(person.programs || [])
      });
      continue;
    }

    const current = merged.get(canonicalId);
    (person.signatureTerms || []).forEach((term) => current.signatureTerms.add(term));
    getFacultySignatureTerms(db, canonicalId).forEach((term) => current.signatureTerms.add(term));
    (person.programs || []).forEach((program) => current.programs.add(program));
    if (!current.orcid && person.orcid) {
      current.orcid = person.orcid;
    }
    if (!current.email && person.email) {
      current.email = person.email;
    }
    if (!current.name && person.name) {
      current.name = person.name;
    }
    if (!current.startDate || (person.startDate && person.startDate < current.startDate)) {
      current.startDate = person.startDate;
    }
  }

  return Array.from(merged.values()).map((person) => ({
    ...person,
    signatureTerms: Array.from(person.signatureTerms),
    programs: Array.from(person.programs)
  }));
};

const main = async () => {
  const csvText = await readFile(CSV_PATH, 'utf8');
  const rows = parseCsv(csvText);
  const db = initDb();
  const parsedFaculty = parseFaculty(rows);
  const faculty = canonicalizeFaculty(db, parsedFaculty);

  const orgNamesOverride = parseList(ORG_NAMES_OVERRIDE);
  const fiscalYears = parseYearList(FISCAL_YEARS_OVERRIDE);

  const results = [];
  const failures = [];

  for (const person of faculty) {
    const orgNames = (() => {
      const base = orgNamesOverride.length ? orgNamesOverride : person.orgNames;
      const merged = [...base];
      EXTRA_ORG_NAMES.forEach((term) => {
        if (!merged.some((entry) => entry.toLowerCase() === term.toLowerCase())) {
          merged.push(term);
        }
      });
      return merged;
    })();
    console.log(`Searching NIH RePORTER for ${person.name}...`);

    try {
      const { results: projects, searchUrl } = await fetchProjectsWithOrgFallback(person, {
        fiscalYears,
        orgNames
      });
      const eligibleProjects = filterProjectsByStartDate(projects, person.startDate);
      const grants = mapGrants(person, eligibleProjects);
      replaceFacultyGrants(db, person.id, grants, 'nih_reporter');
      const programAssociations = getProgramAssociationsForFaculty(db, person.id);
      const programs = Array.from(
        new Set(programAssociations.map((entry) => entry.program).filter(Boolean))
      );

      results.push({
        id: person.id,
        name: person.name,
        foreName: person.foreName || '',
        lastName: person.lastName || '',
        department: person.department,
        programs,
        programAssociations,
        reporterUrl: searchUrl,
        grants
      });
    } catch (error) {
      console.error(`Failed to fetch grants for ${person.name}: ${error.message}`);
      failures.push(`${person.name}: ${error.message}`);
    }

    await sleep(REQUEST_DELAY_MS);
  }

  if (failures.length > 0) {
    db.close();
    throw new Error(
      `NIH RePORTER refresh failed for ${failures.length} faculty:\n${failures.join('\n')}`
    );
  }

  const updatedAt = new Date().toISOString();
  const output = {
    updated: updatedAt.slice(0, 10),
    updatedAt,
    source: 'NIH RePORTER API',
    faculty: results
  };

  await writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${OUTPUT_PATH}`);
  db.close();
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
