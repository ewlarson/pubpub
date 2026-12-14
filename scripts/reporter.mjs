import dotenv from 'dotenv';
import { filterCuratedGrants } from './grant-curation.mjs';
import { existsSync } from 'node:fs';
import path from 'node:path';

const envLocal = path.resolve('.env.local');
if (existsSync(envLocal)) {
  dotenv.config({ path: envLocal });
} else {
  dotenv.config();
}

const API_URL = process.env.REPORTER_API_URL || 'https://api.reporter.nih.gov/v2/projects/search';

const parsedDelay = Number(process.env.REPORTER_DELAY_MS);
const parsedLimit = Number(process.env.REPORTER_PAGE_LIMIT);
export const REQUEST_DELAY_MS = Number.isFinite(parsedDelay) ? parsedDelay : 1100;
const PAGE_LIMIT = Number.isFinite(parsedLimit) ? parsedLimit : 500;

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const INCLUDE_FIELDS = [
  'ProjectNum',
  'CoreProjectNum',
  'ProjectTitle',
  'ProjectStartDate',
  'ProjectEndDate',
  'AwardAmount',
  'FiscalYear',
  'PrincipalInvestigators',
  'Organization',
  'ProjectDetailUrl'
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeKey = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const buildPiNames = (person) => {
  const first = person.foreName?.trim() || '';
  const last = person.lastName?.trim() || '';
  const anyName = `${first} ${last}`.trim();
  return [
    {
      first_name: first,
      last_name: last,
      any_name: anyName
    }
  ];
};

const toDate = (value) => {
  if (!value) {
    return '';
  }
  const iso = String(value);
  return iso.length >= 10 ? iso.slice(0, 10) : iso;
};

const parseProjectDate = (value) => {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const filterProjectsByStartDate = (projects, startDate) => {
  if (!startDate) {
    return projects;
  }
  return projects.filter((project) => {
    const projectStart = parseProjectDate(project.project_start_date);
    if (!projectStart) {
      return true;
    }
    return projectStart >= startDate;
  });
};

const resolveRole = (person, principalInvestigators) => {
  if (!Array.isArray(principalInvestigators) || principalInvestigators.length === 0) {
    return 'Not listed';
  }
  const target = normalizeKey(`${person.foreName} ${person.lastName}`);
  const match = principalInvestigators.find((pi) => {
    const name = pi.full_name || `${pi.first_name || ''} ${pi.last_name || ''}`;
    const normalized = normalizeKey(name);
    return normalized === target || normalized.includes(target) || target.includes(normalized);
  });

  if (!match) {
    return 'Not listed';
  }
  return match.is_contact_pi ? 'Contact PI' : 'PI';
};

const reporterSearch = async (payload, { maxRetries = 6 } = {}) => {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (response.ok) {
        return response.json();
      }

      if (RETRYABLE_STATUSES.has(response.status)) {
        const baseDelay = 800 * 2 ** attempt;
        const jitter = 1 + Math.random() * 0.25;
        await sleep(baseDelay * jitter);
        continue;
      }

      const errorBody = await response.text();
      throw new Error(`NIH RePORTER request failed (${response.status}): ${errorBody}`);
    } catch (error) {
      clearTimeout(timeout);
      if (attempt < maxRetries - 1) {
        const baseDelay = 800 * 2 ** attempt;
        const jitter = 1 + Math.random() * 0.25;
        await sleep(baseDelay * jitter);
        continue;
      }
      throw error;
    }
  }

  throw new Error('NIH RePORTER request failed after retries');
};

export const fetchProjectsForPerson = async (person, { fiscalYears, orgNames }) => {
  const criteria = {
    pi_names: buildPiNames(person),
    fiscal_years: Array.isArray(fiscalYears) && fiscalYears.length > 0 ? fiscalYears : []
  };
  if (Array.isArray(orgNames) && orgNames.length > 0) {
    criteria.org_names = orgNames;
  }

  let offset = 0;
  let total = null;
  let searchUrl = '';
  const results = [];

  while (true) {
    const payload = {
      criteria,
      include_fields: INCLUDE_FIELDS,
      offset,
      limit: PAGE_LIMIT
    };

    const data = await reporterSearch(payload);
    const pageResults =
      data?.results || data?.projects || data?.data || data?.items || [];
    const meta = data?.meta || {};

    if (!searchUrl) {
      searchUrl = meta?.url || meta?.search_url || '';
    }

    if (typeof meta?.total === 'number') {
      total = meta.total;
    } else if (typeof meta?.total_count === 'number') {
      total = meta.total_count;
    }

    results.push(...pageResults);

    if (!pageResults.length) {
      break;
    }
    if (pageResults.length < PAGE_LIMIT) {
      break;
    }

    offset += PAGE_LIMIT;
    if (total !== null && offset >= total) {
      break;
    }
    if (offset >= 15_000) {
      console.warn(`Offset cap hit for ${person.name}; truncating results.`);
      break;
    }

    await sleep(REQUEST_DELAY_MS);
  }

  return { results, searchUrl };
};

const uniqueBy = (items, getKey) => {
  const seen = new Set();
  const output = [];
  items.forEach((item) => {
    const key = getKey(item);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    output.push(item);
  });
  return output;
};

const isInvalidOrgNameError = (error) =>
  /invalid org name/i.test(String(error?.message || ''));

export const fetchProjectsWithOrgFallback = async (person, options) => {
  try {
    return await fetchProjectsForPerson(person, options);
  } catch (error) {
    const orgNames = options.orgNames || [];
    if (!isInvalidOrgNameError(error) || orgNames.length < 2) {
      throw error;
    }

    console.warn(
      `${person.name}: validating organization names individually after NIH RePORTER rejected the combined query.`
    );
    const results = [];
    let searchUrl = '';
    let validOrgCount = 0;

    for (const orgName of orgNames) {
      try {
        const response = await fetchProjectsForPerson(person, {
          ...options,
          orgNames: [orgName]
        });
        validOrgCount += 1;
        results.push(...response.results);
        searchUrl ||= response.searchUrl;
      } catch (orgError) {
        if (!isInvalidOrgNameError(orgError)) {
          throw orgError;
        }
        console.warn(`${person.name}: skipping invalid NIH organization name "${orgName}".`);
      }
    }

    if (validOrgCount === 0) {
      throw error;
    }

    return { results, searchUrl };
  }
};

export const mapGrants = (person, projects, getRole = resolveRole) => {
  const grants = projects.map((project) => {
    const parsedAmount = Number(project.award_amount ?? NaN);
    const amount = Number.isFinite(parsedAmount) ? parsedAmount : null;
    const parsedYear = Number(project.fiscal_year);
    const fiscalYear = Number.isFinite(parsedYear) ? parsedYear : null;
    return {
      id: project.project_num || project.core_project_num || String(project.appl_id || ''),
      title: project.project_title || '',
      role: getRole(person, project.principal_investigators),
      amount,
      startDate: toDate(project.project_start_date),
      endDate: toDate(project.project_end_date),
      fiscalYear,
      url: project.project_detail_url || '',
      coreProjectNum: project.core_project_num || ''
    };
  });

  const deduped = uniqueBy(grants, (grant) => `${grant.id}-${grant.fiscalYear || ''}`);
  return filterCuratedGrants(person.id, deduped)
    .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
};
