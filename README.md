# pubpub

Static publication dashboard for University of Minnesota CTSI faculty members. Built with React + Vite and deployed to GitHub Pages.

## Quickstart

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

Run the same code-quality checks used by CI:

```bash
npm run check
```

Use Node.js 24 as in CI, or Node.js 22.15+ for the test loader. The combined
check runs ESLint, the test suite with coverage, and a production build.

- `npm test` runs the tests without instrumentation.
- `npm run coverage` runs the tests and requires 80% overall line coverage.
  Open `coverage/index.html` to inspect uncovered lines and branches.
  Istanbul counts all JS, JSX and MJS files in `src/` and `scripts/`, including
  unimported modules and data builds invoked in child processes.
- The React tests use jsdom and local fixtures. PNG tests check drawing calls
  and dimensions with a mocked canvas. They do not compare rendered pixels.

Preview the production build locally:

```bash
npm run preview
```

## Faculty collaborations

The Collaboration tab opens on publications. Choose **Grants** or use
`?tab=collaboration&source=grants` for shared projects. A pair consists of two
CTSI faculty members listed on the same publication or NIH RePORTER project.
Project numbers follow the Faculty Grants grouping, including combined K99/R00
phases. Annual awards appear in the project details and count once per project.
Records without an identifiable project number do not create pairs.

Search by either faculty member, shared title, or grant number. The collaboration
CSV contains one row per matching pair. A paper or project with three faculty
appears in three pairs and counts once in the shared total. **Show network graph**
opens the optional publication network and its PNG and SVG exports.

## CSV exports

On the Faculty Grants tab, overall funding and fiscal-year charts count each annual
award once across faculty, using its grant ID and fiscal year. Project totals
and the grant-type chart count unique project groups. Faculty totals and CSV
exports retain each faculty association, so their amounts may overlap when
faculty share an award.

On the Faculty Grants tab, **Download Detailed CSV** exports one row per faculty member
and Group Number, using the same groups as the dashboard. Amount is the sum of
the group's available annual award amounts; Start Date is the earliest known
start and End Date is the latest known end. Unknown amounts stay blank-marked
(`—`), while zero remains numeric. Distinct grant IDs, core project numbers,
roles, fiscal years, titles, and URLs are joined with ` | ` so no year's metadata
is silently discarded. The export follows the current faculty filters.

## Data

This project is hosted on GitHub Pages, so runtime data must remain static JSON files:
- `public/data/publications.json`
- `public/data/scholars.json`
- `public/data/grants.json`
- `public/data/trainee-grants.json`

Canonical data now lives in SQLite (`data/pubpub.sqlite`) and build scripts export those
tables back to static JSON for the frontend.

### Building data from PubMed

There is a Node script that reads `data/CTSI Faculty - Sheet1.csv`, queries PubMed E-utilities, and writes `public/data/publications.json`:

```bash
NCBI_EMAIL="you@umn.edu" NCBI_TOOL="ctsi_pubpub" NCBI_API_KEY="..." PUB_YEAR_START=2025 PUB_YEAR_END=2025 npm run build:data
```

You can also put secrets in `.env.local` (already gitignored):

```bash
NCBI_EMAIL=you@umn.edu
NCBI_TOOL=ctsi_pubpub
NCBI_API_KEY=your_pubmed_key
PUB_YEAR_START=2025
PUB_YEAR_END=2025
PUB_VALIDATE_AFFILIATION=true
PUB_USE_INITIALS=true
```

### Building T scholar publications

The T scholar dashboard is generated from
`data/CTSI T Scholars - TRDP TL1 T32.csv`. The build searches PubMed from each
scholar's funding start date through the refresh date.

```bash
NCBI_EMAIL="you@umn.edu" NCBI_TOOL="ctsi_pubpub" NCBI_API_KEY="..." npm run build:scholars
```

The roster's `signature_terms` field holds pipe-separated organizations and
email identifiers. For this public repository, store email terms as `sha256:`
followed by the hex SHA-256 digest of the trimmed, lowercased address. Do not
include contact details in the static exports. RePORTER accepts organization
terms plus any aliases in Additional Grant Organizations.

An exact ORCID match takes priority regardless of affiliation. When no author
matches by ORCID, the build checks the full first name and surname against
each author's own PubMed affiliation records. Middle names and initials after
a full first name are allowed. At least one listed institution or email must
match that same author. A different valid ORCID on the author disqualifies
the fallback when the roster has an ORCID. Full names alone, initials alone
and coauthor affiliations cannot qualify a paper.

This fallback also covers trainees without a valid ORCID. Rows need a full
name, a funding start date, and either an ORCID or signature terms. Terms are
checked locally. The build stops on truncated PubMed searches to avoid
publishing an incomplete set of matches.

### Trainee Grants

Run `npm run build:trainee-grants` to rebuild `?tab=trainee-grants` from the T
scholar CSV. RePORTER uses first and last names, so a missing ORCID does
not prevent a grant search. The search covers the funding start year through
the current federal fiscal year. Only projects with a known start date from
the funding start through today qualify, even after training ends.

An exact investigator name must match at the University of Minnesota or one
of the organizations or aliases from the roster. Use
RePORTER institution names in this column. A matched RePORTER profile ID can
also link projects at other institutions. Matches may miss name changes or
unlisted institutions and should be reviewed for namesakes. The JSON retains
all eligible trainees. The table and CSVs show those with qualifying grants.

### Building data from NIH RePORTER

There is a Node script that reads `data/CTSI Faculty - Sheet1.csv`, queries the NIH RePORTER API, and writes `public/data/grants.json`:

```bash
npm run build:grants
```

### Canonical SQLite build flow (recommended)

Run the full relational pipeline:

```bash
npm run build:data:all
```

This runs:
1. `npm run ingest:faculty` (upsert canonical faculty identities/programs)
2. `npm run build:data` (PubMed harvest into relational tables)
3. `npm run build:scholars` (ORCID and full-name PubMed harvest for TRDP, TL1, and T32 scholars)
4. `npm run build:grants` (NIH RePORTER harvest into relational tables)
5. `npm run build:trainee-grants` (write the separate trainee grant JSON)
6. `npm run export:data` (emit the faculty publication and grant JSON files)

Quick data-quality report:

```bash
npm run audit:data
```

### Nightly data refresh

The `Refresh data nightly` GitHub Actions workflow runs the full data pipeline
every day at 3:00 a.m. America/Chicago time, commits changed static exports
(including `public/data/scholars.json`) to `main`, and triggers the existing
GitHub Pages deployment workflow.
It restores and saves `data/pubpub.sqlite` with the Actions cache so publication
history persists between hosted crawls. It can also be run manually from the
Actions tab.

Configure these repository Actions secrets before running it:

- `NCBI_EMAIL` (required): the contact email sent to NCBI E-utilities
- `NCBI_API_KEY` (optional): an NCBI API key for higher request limits

Optional environment variables (add to `.env.local` if desired):

```bash
REPORTER_ORG_NAMES=University of Minnesota|UNIV OF MINNESOTA
REPORTER_FISCAL_YEARS=2024,2025
REPORTER_DELAY_MS=1200
REPORTER_API_URL=https://api.reporter.nih.gov/v2/projects/search
REPORTER_DEFAULT_ORG=University of Minnesota
REPORTER_EXTRA_ORG_NAMES=MINNEAPOLIS VA MEDICAL CENTER
REPORTER_PAGE_LIMIT=500
```

Notes:
- If `PUB_YEAR_START` is not provided, the script uses each faculty member's `start date` from the CSV.
- By default, the script queries through today's date (not just the end of the calendar year).
- `PUB_VALIDATE_AFFILIATION` (default `true`) filters results so the matched author has an affiliation that includes the allowed terms (e.g., University of Minnesota).
- `PUB_USE_INITIALS` (default `true`) includes initial-based author matches when no ORCID is available.
- `PUBPUB_DB_PATH` (default `data/pubpub.sqlite`) sets the SQLite database location.
- When `start date` is used, month/day are respected; if PubMed only provides a month/year, the script treats it as the first of that month.

### SQLite persistence + curation

Harvested publications and curator feedback now live in SQLite so they persist
between crawls. The build script writes to `data/pubpub.sqlite` by default; set
`PUBPUB_DB_PATH` to override.

Tables (created automatically):
- `faculty` (canonical faculty identity rows)
- `faculty_aliases` (alternate names/emails/ORCIDs for merge tracking)
- `faculty_programs` (program memberships with dates)
- `faculty_signature_terms` (stored `signature_terms` entries, including multi-affiliation org terms)
- `publications` (metadata keyed by PMID)
- `faculty_publications` (join table with first/last seen timestamps)
- `curation` (true/false positive labels)
- `faculty_publication_coauthors` (co-author names per faculty/PMID)
- `grants` (NIH RePORTER grant metadata)
- `faculty_grants` (faculty-grant relationship + role/amount)

To mark false/true positives, insert rows into `curation`:

```bash
sqlite3 data/pubpub.sqlite \
  "INSERT INTO curation (faculty_id, pmid, verdict, updated_at) \
   VALUES ('haynes-david', '41373131', 'false_positive', datetime('now')) \
   ON CONFLICT(faculty_id, pmid) DO UPDATE SET \
     verdict=excluded.verdict, updated_at=excluded.updated_at;"
```

The build step will:
- exclude `false_positive` PMIDs
- allow `true_positive` PMIDs to override affiliation filters
- emit per-faculty signal summaries (`signals`) into `public/data/publications.json`

If `data/curation.json` exists and the database has no curation rows yet, it is
used once as a seed (legacy import).

Identity overrides for known merges/splits are stored in
`data/faculty-identity-overrides.json`.

Known incorrect faculty/grant associations are recorded in
`data/grant-exclusions.json`. Each entry identifies the canonical `facultyId`
and `coreProjectNum`, with a reason and source issue. The correction covers all
annual awards, renewals, and supplements of that project for that faculty member.
Both the grant refresh and standalone static export apply these exclusions, so
previously cached database rows cannot reappear in the dashboard. Other faculty
and other projects are unaffected.

Minimal schema:

```json
{
  "updated": "YYYY-MM-DD",
  "updatedAt": "YYYY-MM-DDTHH:mm:ss.sssZ",
  "source": "optional string",
  "faculty": [
    {
      "id": "unique-id",
      "name": "Full Name, Credentials",
      "department": "Department or Institute",
      "areas": ["Research area"],
      "orcid": "0000-0000-0000-0000",
      "publications": [
        {
          "id": "unique-id",
          "title": "Publication title",
          "journal": "Journal name",
          "year": 2026,
          "doi": "10.xxxx/xxxx",
          "url": "https://..."
        }
      ]
    }
  ]
}
```

Grant schema (for `public/data/grants.json`):

```json
{
  "updated": "YYYY-MM-DD",
  "updatedAt": "YYYY-MM-DDTHH:mm:ss.sssZ",
  "source": "optional string",
  "faculty": [
    {
      "id": "unique-id",
      "name": "Full Name, Credentials",
      "department": "Department or Institute",
      "programs": ["Program name"],
      "grants": [
        {
          "id": "5R01AA000000-01",
          "title": "Project title",
          "role": "Contact PI",
          "amount": 250000,
          "startDate": "2024-07-01",
          "endDate": "2025-06-30",
          "url": "https://reporter.nih.gov/project-details/...."
        }
      ]
    }
  ]
}
```

## Deploying to GitHub Pages

This repo includes `.github/workflows/deploy.yml` for GitHub Pages.

1. In GitHub, go to **Settings → Pages**.
2. Under **Build and deployment**, select **GitHub Actions**.
3. Push to `main` and the workflow will publish the site.

Because Pages is static hosting, do not serve SQLite directly to the browser.
Always export DB contents into `public/data/*.json` before deploy.

## Notes

- The Vite `base` option is set to `./` to keep asset paths relative for GitHub Pages.
- Update the UI in `src/App.jsx` and styles in `src/styles.css`.
- Deep link to a faculty member with `?faculty=serena-xiong` or `?faculty=Serena%20Xiong` in the URL.

### Publication versions

When PubMed explicitly links a preprint to a journal article and both are in a
researcher's eligible results, both faculty and T Scholar refreshes count the journal version
once. The original preprint is retained under the journal's `preprintVersions`
field in JSON for provenance. Standalone preprints and ambiguous or incomplete
version links remain counted; matching titles alone do not merge publications.
Summary statistics and CSV exports use the retained publication list and the
journal article's publication year. See [issue #30 verification](docs/reviews/issue-30/README.md).

Faculty version metadata is persisted in SQLite. The faculty refresh enriches
legacy cached records once; standalone export uses the stored evidence offline
and applies the same rule after faculty-specific curation. Records without
version metadata remain counted until refreshed. Both source publications
remain in the database; only the reported list and derived statistics are
consolidated.
