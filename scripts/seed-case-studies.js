/**
 * @file scripts/seed-case-studies.js
 * @description Idempotent script to create/update and publish the 4 developer case studies
 * in Hygraph CMS from `src/lib/projectCaseStudies.json`.
 *
 * Usage:
 *   HYGRAPH_PAT_TOKEN=<your-permanent-auth-token> node scripts/seed-case-studies.js
 *   node scripts/seed-case-studies.js --dry-run
 *
 * Notes:
 * - Reads `HYGRAPH_PAT_TOKEN` from process.env or `.env.local`.
 * - Uses Hygraph's Read/Write Content API endpoint by default (avoiding CDN cache lag on mutations).
 * - Maps `caseStudy.status` -> Hygraph `projectStatus` (`status` is a reserved keyword in Hygraph).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GraphQLClient, gql } from 'graphql-request';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_MUTATION_ENDPOINT =
  'https://api-us-west-2.hygraph.com/v2/cmleb20kj014707w90z5k39wb/master';

/**
 * Loads missing environment variables from `.env.local` if present.
 */
function loadDotEnvLocal() {
  const envPath = path.join(ROOT_DIR, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

const GET_EXISTING_CASE_STUDY = gql`
  query GetExistingCaseStudy($slug: String!) {
    caseStudy(where: { slug: $slug }, stage: DRAFT) {
      id
      slug
      sortOrder
      keyDecisions {
        id
      }
    }
  }
`;

const CREATE_CASE_STUDY = gql`
  mutation CreateCaseStudy($data: CaseStudyCreateInput!) {
    createCaseStudy(data: $data) {
      id
      slug
      title
    }
  }
`;

const UPDATE_CASE_STUDY = gql`
  mutation UpdateCaseStudy($slug: String!, $data: CaseStudyUpdateInput!) {
    updateCaseStudy(where: { slug: $slug }, data: $data) {
      id
      slug
      title
    }
  }
`;

const PUBLISH_CASE_STUDY = gql`
  mutation PublishCaseStudy($slug: String!) {
    publishCaseStudy(where: { slug: $slug }, to: PUBLISHED) {
      id
      slug
      stage
    }
  }
`;

/**
 * Converts a project record from `projectCaseStudies.json` into Hygraph scalar + component fields.
 */
function buildBaseFields(project, index) {
  const cs = project.caseStudy;
  return {
    title: project.title,
    slug: project.slug,
    description: project.description,
    longDescription: project.longDescription || null,
    techStack: project.techStack || [],
    githubUrl: project.githubUrl || null,
    liveUrl: project.liveUrl || null,
    featured: project.featured ?? true,
    sortOrder: typeof project.sortOrder === 'number' ? project.sortOrder : index + 1,
    roleTitle: cs?.roleTitle || null,
    scope: cs?.scope || null,
    projectStatus: cs?.status || null,
    problem: cs?.problem?.length ? cs.problem.join('\n\n') : null,
    roleSummary: cs?.roleSummary || null,
    roleHighlights: cs?.roleHighlights?.length ? cs.roleHighlights.join('\n') : null,
    outcomeSummary: cs?.outcomeSummary || null,
    outcomeHighlights: cs?.outcomeHighlights?.length ? cs.outcomeHighlights.join('\n') : null,
  };
}

async function main() {
  loadDotEnvLocal();

  const isDryRun = process.argv.includes('--dry-run');
  const endpoint =
    process.env.HYGRAPH_MUTATION_ENDPOINT ||
    process.env.HYGRAPH_ENDPOINT ||
    DEFAULT_MUTATION_ENDPOINT;
  const token = (process.env.HYGRAPH_PAT_TOKEN || '').trim();

  const dataPath = path.join(ROOT_DIR, 'src/lib/projectCaseStudies.json');
  const projects = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

  if (!Array.isArray(projects) || projects.length === 0) {
    console.error('❌ No case studies found in src/lib/projectCaseStudies.json');
    process.exit(1);
  }

  if (isDryRun) {
    console.log(`🧪 [dry-run] Would seed ${projects.length} CaseStudy entries to ${endpoint}:\n`);
    projects.forEach((project, idx) => {
      const base = buildBaseFields(project, idx);
      const decisionCount = project.caseStudy?.keyDecisions?.length || 0;
      console.log(
        `  ${base.sortOrder}. ${base.slug} — "${base.title}" (projectStatus: ${base.projectStatus ?? 'none'}, decisions: ${decisionCount})`
      );
    });
    return;
  }

  if (!token) {
    console.error(
      '❌ Missing HYGRAPH_PAT_TOKEN. Provide a Hygraph Permanent Auth Token with CaseStudy create/update/publish permissions:\n' +
        '   HYGRAPH_PAT_TOKEN=... npm run seed-case-studies'
    );
    process.exit(1);
  }

  const client = new GraphQLClient(endpoint, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  console.log(`🚀 Seeding ${projects.length} CaseStudy entries into Hygraph (${endpoint})...\n`);

  for (let i = 0; i < projects.length; i += 1) {
    const project = projects[i];
    const baseFields = buildBaseFields(project, i);
    const decisions = (project.caseStudy?.keyDecisions || []).map((d) => ({
      title: d.title,
      summary: d.summary,
    }));

    const existingRes = await client.request(GET_EXISTING_CASE_STUDY, { slug: project.slug });
    const existing = existingRes?.caseStudy;

    if (!existing) {
      const createData = {
        ...baseFields,
        ...(decisions.length > 0 ? { keyDecisions: { create: decisions } } : {}),
      };
      const created = await client.request(CREATE_CASE_STUDY, { data: createData });
      console.log(`  ➕ Created "${project.slug}" (id: ${created.createCaseStudy.id})`);
    } else {
      const existingDecisionDeletes = (existing.keyDecisions || []).map((d) => ({ id: d.id }));
      const keyDecisionsUpdate = {};
      if (existingDecisionDeletes.length > 0) {
        keyDecisionsUpdate.delete = existingDecisionDeletes;
      }
      if (decisions.length > 0) {
        keyDecisionsUpdate.create = decisions.map((data) => ({ data }));
      }

      const updateData = {
        ...baseFields,
        ...(Object.keys(keyDecisionsUpdate).length > 0 ? { keyDecisions: keyDecisionsUpdate } : {}),
      };
      const updated = await client.request(UPDATE_CASE_STUDY, {
        slug: project.slug,
        data: updateData,
      });
      console.log(`  🔄 Updated "${project.slug}" (id: ${updated.updateCaseStudy.id})`);
    }

    const published = await client.request(PUBLISH_CASE_STUDY, { slug: project.slug });
    console.log(`  ✅ Published "${published.publishCaseStudy.slug}" -> ${published.publishCaseStudy.stage}`);
  }

  console.log('\n🎉 All CaseStudy entries created/updated and published in Hygraph.');
}

main().catch((err) => {
  const errors = err?.response?.errors;
  console.error(
    '❌ Error seeding Hygraph CaseStudy entries:',
    errors ? JSON.stringify(errors, null, 2) : err
  );
  process.exit(1);
});
