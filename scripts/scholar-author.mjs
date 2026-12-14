import { createHash } from 'node:crypto';
import { normalizeOrcid } from './scholars.mjs';

export const toArray = value => value == null ? [] : Array.isArray(value) ? value : [value];
export const getText = value => String(typeof value === 'object' ? value?.['#text'] ?? '' : value ?? '');

const words = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const getAuthorOrcid = author => {
  for (const identifier of toArray(author?.Identifier)) {
    const source = identifier?.['@_Source'];
    const orcid = normalizeOrcid(getText(identifier));
    if (orcid && (!source || /orcid/i.test(source))) return orcid;
  }
  return '';
};

const matchesName = (author, scholar) => {
  const first = words(scholar.foreName);
  const given = words(getText(author.ForeName));
  return first.length > 1 && (given === first || given.startsWith(first + ' ')) &&
    words(getText(author.LastName)) === words(scholar.lastName);
};

const matchesEmail = (email, term) => term.startsWith('sha256:')
  ? createHash('sha256').update(email).digest('hex') === term.slice(7)
  : email === term.toLowerCase();

const matchesSignature = (author, terms) => {
  for (const info of toArray(author.AffiliationInfo)) {
    for (const entry of toArray(info.Affiliation ?? info)) {
      const text = getText(entry).toLowerCase();
      const affiliation = ' ' + words(text) + ' ';
      const emails = text.match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/g) || [];
      for (const term of terms) {
        if (term.startsWith('sha256:') || term.includes('@')) {
          if (emails.some(email => matchesEmail(email, term))) return true;
        } else {
          const phrase = words(term);
          if (phrase && affiliation.includes(' ' + phrase + ' ')) return true;
        }
      }
    }
  }
  return false;
};

export const findScholarAuthor = (authors, scholar) => {
  const orcid = normalizeOrcid(scholar.orcid);
  if (orcid) {
    const index = authors.findIndex(author => getAuthorOrcid(author) === orcid);
    if (index >= 0) return index;
  }
  // A different valid ORCID is evidence against a name-based match.
  if (!scholar.signatureTerms?.length) return -1;
  return authors.findIndex(author =>
    matchesName(author, scholar) && !(orcid && getAuthorOrcid(author)) &&
    matchesSignature(author, scholar.signatureTerms)
  );
};
