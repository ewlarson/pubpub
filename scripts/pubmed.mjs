const ESEARCH_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi';
const ESUMMARY_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi';
const EFETCH_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi';

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const isPlaceholderNcbiEmail = (value) => {
  const email = String(value || '').trim().toLowerCase();
  const separatorIndex = email.lastIndexOf('@');

  if (separatorIndex <= 0 || separatorIndex === email.length - 1) {
    return true;
  }

  return email.slice(separatorIndex + 1) === 'example.com';
};

const buildQueryString = (params) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') {
      return;
    }
    query.set(key, String(value));
  });
  return query.toString();
};

export async function ncbiGetJson(url, params, { maxRetries = 8 } = {}) {
  const queryString = buildQueryString(params);
  const requestUrl = `${url}?${queryString}`;

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(requestUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timeout);

      if (response.ok) {
        return await response.json();
      }

      if (RETRYABLE_STATUSES.has(response.status)) {
        const baseDelay = 800 * 2 ** attempt;
        const jitter = 1 + Math.random() * 0.25;
        await sleep(baseDelay * jitter);
        continue;
      }

      const errorBody = await response.text();
      throw new Error(`NCBI request failed (${response.status}): ${errorBody}`);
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

  throw new Error('NCBI request failed after retries');
}

export async function ncbiGetText(url, params, { maxRetries = 8 } = {}) {
  const queryString = buildQueryString(params);
  const requestUrl = `${url}?${queryString}`;

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(requestUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timeout);

      if (response.ok) {
        return await response.text();
      }

      if (RETRYABLE_STATUSES.has(response.status)) {
        const baseDelay = 800 * 2 ** attempt;
        const jitter = 1 + Math.random() * 0.25;
        await sleep(baseDelay * jitter);
        continue;
      }

      const errorBody = await response.text();
      throw new Error(`NCBI request failed (${response.status}): ${errorBody}`);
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

  throw new Error('NCBI request failed after retries');
}

export async function fetchPmids(term, email, tool, apiKey, { requireComplete = false } = {}) {
  const params = {
    db: 'pubmed',
    term,
    retmode: 'json',
    retmax: requireComplete ? 9999 : 500,
    tool,
    email,
    api_key: apiKey
  };

  const data = await ncbiGetJson(ESEARCH_URL, params);
  const result = data.esearchresult;
  if (requireComplete) {
    if (!Array.isArray(result?.idlist) || result.errorlist?.fieldsnotfound?.length) {
      throw new Error('Invalid PubMed search response');
    }
    if (Number(result.count) > result.idlist.length) {
      throw new Error(`Incomplete PubMed search: received ${result.idlist.length} of ${result.count} IDs`);
    }
  }
  return result?.idlist ?? [];
}

export async function fetchSummaries(pmids, email, tool, apiKey) {
  if (!pmids.length) {
    return [];
  }

  const params = {
    db: 'pubmed',
    id: pmids.join(','),
    retmode: 'json',
    tool,
    email,
    api_key: apiKey
  };

  const data = await ncbiGetJson(ESUMMARY_URL, params);
  const result = data?.result;
  if (!result || !result.uids) {
    return [];
  }

  return result.uids.map((uid) => result[uid]).filter(Boolean);
}

export async function fetchArticleXml(pmids, email, tool, apiKey) {
  if (!pmids.length) {
    return '';
  }

  const params = {
    db: 'pubmed',
    id: pmids.join(','),
    retmode: 'xml',
    tool,
    email,
    api_key: apiKey
  };

  return ncbiGetText(EFETCH_URL, params);
}
