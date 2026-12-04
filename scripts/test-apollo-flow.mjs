/**
 * Smoke-test Apollo mapping without printing the API key.
 * Usage (from services/): npx dotenv -e .env -- node scripts/test-apollo-flow.mjs
 */
const key = (process.env.APOLLO_API_KEY || '').trim();
if (!key) {
  console.error('APOLLO_CONFIGURED=no');
  process.exit(1);
}

console.log(`APOLLO_CONFIGURED=yes key_len=${key.length}`);

const headers = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-cache',
  'x-api-key': key,
};

const healthRes = await fetch('https://api.apollo.io/api/v1/auth/health', {
  method: 'GET',
  headers,
});
const healthJson = await healthRes.json().catch(() => ({}));
console.log(
  JSON.stringify({
    healthStatus: healthRes.status,
    healthy: healthJson?.healthy ?? null,
    isLoggedIn: healthJson?.is_logged_in ?? null,
  }),
);

if (!healthRes.ok || !healthJson?.healthy || !healthJson?.is_logged_in) {
  process.exit(2);
}

const orgRes = await fetch(
  'https://api.apollo.io/api/v1/organizations/enrich?domain=apollo.io',
  { method: 'GET', headers },
);
const orgText = await orgRes.text();
let orgJson = {};
try {
  orgJson = JSON.parse(orgText);
} catch {
  orgJson = {};
}
console.log(
  JSON.stringify({
    orgEnrichStatus: orgRes.status,
    orgName: orgJson?.organization?.name ?? null,
    orgDomain: orgJson?.organization?.primary_domain ?? null,
    estimatedEmployees:
      orgJson?.organization?.estimated_num_employees ?? null,
    orgError: orgJson?.error ?? orgJson?.message ?? null,
  }),
);

const peopleRes = await fetch(
  'https://api.apollo.io/api/v1/mixed_people/api_search',
  {
    method: 'POST',
    headers,
    body: JSON.stringify({
      page: 1,
      per_page: 5,
      person_titles: ['software engineer', 'product manager'],
      include_similar_titles: true,
      q_organization_domains_list: ['apollo.io'],
    }),
  },
);
const peopleText = await peopleRes.text();
let peopleJson = {};
try {
  peopleJson = JSON.parse(peopleText);
} catch {
  peopleJson = {};
}
console.log(
  JSON.stringify({
    peopleSearchStatus: peopleRes.status,
    totalEntries: peopleJson?.total_entries ?? null,
    sampleTitles: Array.isArray(peopleJson?.people)
      ? peopleJson.people
          .map((person) => person.title)
          .filter(Boolean)
          .slice(0, 3)
      : [],
    peopleError: peopleJson?.error ?? peopleJson?.message ?? null,
  }),
);

if (peopleRes.status === 403 || orgRes.status === 403) {
  console.log(
    'RESULT=key_ok_but_plan_or_scope_blocks_enrich_search (upgrade Apollo plan / widen API key scopes)',
  );
  process.exit(0);
}

process.exit(peopleRes.ok ? 0 : 3);
