/**
 * Structured Case Study Content for Featured Software Projects
 *
 * Provides hiring-client-focused architecture narratives answering:
 * the problem, role, key technical decisions, and measurable outcomes.
 */

import type { ProjectCaseStudy } from './types';

export const PROJECT_CASE_STUDIES: Record<string, ProjectCaseStudy> = {
  'able-roadmap': {
    roleTitle: 'Lead Full-Stack & Cloud Architect',
    scope: 'Able Roadmap & Able SOE — Multi-Tenant K–12 Student Operating Experience',
    status: 'Pilot-Ready (Phases 0–4 Built & Verified)',
    problem: [
      'Able began as Able Roadmap—a personal finance, budgeting, curriculum, gamification, and AI coaching workspace—and evolved into Able SOE (Student Operating Experience): a multi-tenant K–12 operating layer connecting students, teachers, school leaders, and district IT teams. Students arriving each morning face fragmented assignments across Google Classroom, disconnected life-skill modules, and friction they rarely know how to escalate, while teachers lack a signal-driven view of who actually needs help before class begins.',
      'Designing a single product for K–12 requires fundamentally different interfaces by grade band rather than simple permission toggles. An elementary student working primarily with one homeroom teacher needs a streamlined single-teacher Morning Brief ("Can we talk?"), whereas a departmentalized middle or high school student navigating six periods needs "My Big 3" explainable daily priorities, class-aware "I’m Stuck" routing, and a multi-teacher recipient picker aligned to rotating A/B bell schedules.',
      'On the infrastructure side, K–12 school districts expect strict data isolation and regulatory alignment (FERPA, CA SOPIPA, NY Ed Law 2-d, and AICPA SOC 2 Trust Services Criteria). The textbook approach—provisioning a dedicated Google Cloud project per district—breaks zero-touch onboarding: because Google permanently shut down the programmatic OAuth consent-screen API (IAP OAuth Admin API) in March 2026, per-district GCP projects would force manual console configuration and OAuth brand review for every single district.',
      'Compounding the privacy challenge, Able combines sensitive K–12 minor interaction records with consumer financial connectivity (Plaid) and LLM-powered coaching (Firebase Genkit). Every layer—from Firestore security rules and custom claims to Google Classroom sync, AI prompts, and annual school-year rollovers—had to be engineered fail-closed with zero PII leakage in logs, zero unstructured minor-PII liability in pilot workflows, and verifiable data deletion.',
    ],
    roleSummary:
      'I led the end-to-end architecture and engineering of Able Roadmap and the multi-tenant Able SOE rebuild across Phases 0–4—spanning Terraform IaC, Firebase/GCP multi-tenancy, three isolated Cloud Functions codebases, the React 19 & TypeScript SPA, Google Workspace/Classroom sync, privacy governance, and automated compliance testing.',
    roleHighlights: [
      'Architected a single-project, multi-tenant Google Cloud & Firebase platform combining a central control-plane database (able-enterprise) with per-district native Firestore databases (dist-<slug>), isolated Identity Platform tenants, and dedicated Cloud Storage buckets—supporting both multi-school districts and standalone "District of One" schools.',
      'Built the React 19, TypeScript, Vite, Radix UI, and Tailwind CSS v4 SPA featuring role-branched workflows for Students (Morning Brief, My Big 3 priorities, Start Work deep-links, Return + Replan, Check-In Requests, Courses, Budgeting, Banking, AI Coach), Teachers (Teacher Morning Brief, real-time Attention Queue, Schedule Submission), School/District Admins (anonymous telemetry rollups, Grade Bands, Experience Mode previews, Pilot Onboarding), and IT teams.',
      'Engineered three separated serverless Firebase Cloud Functions codebases: core tenancy, Google Sync, schedules, check-ins, and governance (functions/); Cloud DLP-redacted Firebase Genkit AI coaching with structured tools and safety guardrails (functions-ai/); and server-isolated Plaid banking with AES-256-GCM token encryption (functions-plaid/).',
      'Designed a zero-touch Terraform IaC and CLI provisioning pipeline (provision-district.sh/.ps1) that creates each district’s Identity Platform tenant, native Firestore database, Storage bucket, security rules release, Cloud DNS CNAME + SSL certificate, and bootstrapped IT admin in ~15 seconds.',
      'Built a deterministic Google Workspace/Classroom sync engine and timezone/DST-aware bell-schedule resolver (including rotating A/B days), paired with a typed GoogleGateway emulation layer and seeded scenario generator for full CI verification without a live Workspace domain.',
      'Implemented enterprise Phase 4 data governance driven by a CI-enforced central DATA_REGISTRY—covering cursor-resumable retention sweeps, dry-run Year/Term Rollover, 15-minute signed-URL person exports, 7-day soft-delete person purging, append-only admin audit logs, and verified tenant offboarding.',
      'Authored fail-closed central, tenant, and storage security rules backed by Vitest unit suites, tenancy/gateway contract tests, WCAG 2.1 AA (vitest-axe) accessibility checks, bundle security scans, and 5 Firebase Emulator rules suites.',
    ],
    keyDecisions: [
      {
        title: 'Single GCP Project + Native Identity Platform Multi-Tenancy',
        summary:
          'Rather than creating a GCP project per district, Able SOE runs on one Identity Platform project with a single verified OAuth consent screen and provisions an isolated Identity Platform tenant (google_identity_platform_tenant) plus automated authorized subdomain per district via Terraform. Client browsers inspect window.location.hostname at runtime to bind auth.tenantId, the tenant Firestore database, and the tenant Storage bucket dynamically. Districts that contractually demand a dedicated GCP project remain supported via an opt-in enterprise escape hatch without sacrificing default zero-touch onboarding.',
      },
      {
        title: 'Per-District Native Firestore Databases, Compact Custom Claims & 4-Layer Settings',
        summary:
          'Each district receives its own dedicated Firestore database (dist-<slug>) rather than a shared tenant-filtered database—eliminating cross-tenant hotspotting, enabling per-district IAM Conditions, optional regional data residency or CMEK, and clean database-level offboarding. To stay inside Firebase Auth’s hard 1,000-byte custom-claim limit, buildCompactClaims() encodes multi-school RBAC memberships into a 750-byte soft ceiling (dRoles and single-letter sRoles) so 99.9% of users evaluate security rules with zero extra get() reads, falling back deterministically via sOverflow: true for itinerant staff. Configuration inherits cleanly across DEFAULT_SETTINGS → district → school → gradeBand via Zod-validated sparse overrides.',
      },
      {
        title: 'Scope-Minimized Google Workspace Sync, Bell Schedules & Dual-Gateway Emulation',
        summary:
          'Google Workspace OAuth requests strictly 4 read-only scopes (courses, rosters, directory users, org units) with per-tenant refresh tokens isolated in GCP Secret Manager and CSRF-protected HMAC-SHA256 OAuth state. A single Cloud Scheduler tick fans out per-tenant Pub/Sub jobs guarded by 10-minute lease locks, content-hash diff upserts, and partial-failure resilience, while pure timezone/DST-aware resolvers compute rotating A/B bell schedules and co-taught periods. All sync logic targets an official Discovery-typed GoogleGateway interface backed by a Mulberry32 scenario generator (up to 10 schools / 600+ students) and a local HTTP fake so CI validates pagination, 429 Retry-After backoff, and roster fault recovery end to end.',
      },
      {
        title: 'Deterministic Experience-Mode Classification & 2-Sync Anti-Flapping',
        summary:
          'To branch elementary (single_teacher) and secondary (multi_teacher) UX automatically from Google Classroom rosters, I built a pure, zero-I/O classifyStudent() engine following strict precedence (manual override → auto-detect or OU mapping → grade band default → school default). Auto-detect excludes specials courses (art, music, PE, library, advisory) via word-boundary matching, evaluates distinct-teacher counts and dominant-teacher share, flags borderline cases, and requires 2 consecutive overnight syncs before automatically flipping a student’s mode. Admins inspect changes via a rate-limited Dry-Run Preview (surfacing Changing, Borderline, Insufficient Data, and Conflicting Signals) before triggering cursor-resumable recomputes.',
      },
      {
        title: 'Zero Free-Text Morning Brief, Big 3 Check-Ins & Unified resolveVisibility() Contract',
        summary:
          'Student Morning Brief readiness scales (3-point or 4-point neutral options), My Big 3 daily priorities, and structured "I’m Stuck" / Check-In Requests intentionally eliminate free-text fields in pilot to remove unstructured minor-PII and crisis-text liability. One shared resolveVisibility() function governs both backend visibleTo/pendingFor writes and the student’s pre-submit "Who will see this?" disclosure. Direct client writes are denied, school/district admins and IT are blocked at the rules layer from reading individual student check-ins (consuming only server-aggregated anonymous rollups), and deactivated staff are automatically scrubbed from active visibility arrays.',
      },
      {
        title: 'Central DATA_REGISTRY, Cursor-Resumable Governance & Year-Rollover Engine',
        summary:
          'A single typed DATA_REGISTRY declares every tenant Firestore collection, central collection, Storage prefix, and Secret Manager secret—enforced by a CI completeness test that parses firestore.tenant.rules, firestore.central.rules, and functions/src/** and fails builds if any collection goes unregistered. Scheduled tenant-scoped retention sweeps (chosen over native Firestore TTL for ISO-8601 compatibility, dry-run previews, and deterministic clock testing), mandatory dry-run Year/Term Rollovers with per-student exceptions, 15-minute V4 signed-URL person exports, 7-day soft-delete purging with zero-reference verification, append-only /adminAuditLog entries, and verified tenant offboarding all iterate this registry dynamically.',
      },
      {
        title: 'Three Isolated Cloud Function Codebases: AES-256-GCM Plaid & Cloud DLP Genkit AI',
        summary:
          'High-risk integrations are physically isolated from core school orchestration into dedicated function codebases with least-privilege service accounts, App Check enforcement, and concurrency caps. functions-plaid/ encrypts Plaid access tokens at the application layer using authenticated AES-256-GCM inside server-only plaidSecrets subcollections, validates inbound Plaid webhooks via JWT verification and constant-time SHA-256 body comparison, and prevents races with atomic sync locks and idempotent webhook tracking. functions-ai/ runs Google Cloud DLP PII redaction (with regex fallback) before Gemini inference, enforces strict Zod tool/output schemas, applies age and crisis-support safety guardrails, and tracks token spend via an internal AI Cost Dashboard.',
      },
      {
        title: 'Live Presenter Launchpad, Demo-vs-Prod Guards & Batched CI Deployments',
        summary:
          'To support realistic district pilot demonstrations without risking production tenants, Able SOE ships a live-data Presenter Launchpad and Demo Ops suite powered by a fixture-safe mock engine, 14-day multi-class trend curves, and live student-to-teacher check-in tracing—protected by assertProviderMatchesDemoFlag() so production tenants can never activate fake data and demo tenants can never connect real Google Workspace domains. Operational resilience includes computed 7-step school onboarding readiness (derived strictly from live Firestore state), zero-deploy kill switches for Morning Brief and Check-Ins, and batched Cloud Functions deployment scripts to prevent GCP 429 quota failures in CI.',
      },
    ],
    outcomeSummary:
      'Able evolved from the Able Roadmap financial-literacy and coaching application into Able SOE—a hardened, pilot-ready multi-tenant K–12 Student Operating Experience spanning Phases 0–4, uniting zero-touch cloud infrastructure, daily student-teacher orchestration, and auditable privacy governance.',
    outcomeHighlights: [
      'Zero-touch district and standalone-school provisioning in ~15 seconds via Terraform IaC, Cloud DNS CNAME + SSL automation, and admin bootstrap scripts.',
      'Defense-in-depth multi-tenancy: single verified OAuth consent screen, per-district Identity Platform tenants and native Firestore databases, 0-read compact custom claims, and fail-closed security rules.',
      'End-to-end daily K–12 orchestration connecting Student Morning Brief, My Big 3 priorities, rotating A/B bell schedules, class-scoped "I’m Stuck" check-ins, Teacher Attention Queues, and anonymous district rollups.',
      'Scope-minimized Google Workspace/Classroom sync (4 read-only scopes) verified in CI via Discovery-typed fake and local-HTTP contract suites spanning 10-school, 600+ student scale scenarios.',
      'Enterprise Phase 4 governance enforced by a CI-verified DATA_REGISTRY—delivering cursor-resumable retention sweeps, dry-run Year Rollovers, signed-URL exports, verified person deletion, and clean tenant offboarding.',
      'AICPA SOC 2-aligned financial and AI isolation: AES-256-GCM Plaid token encryption, constant-time webhook verification, Cloud DLP PII redaction prior to Genkit LLM inference, and immutable backend gamification.',
      'Comprehensive automated verification across Vitest unit suites, tenancy and Google Gateway contract tests, WCAG 2.1 AA (vitest-axe) checks, bundle security scans, and 5 Firestore/Storage rules emulator suites.',
      'Zero-deploy operational controls including computed 7-step school onboarding readiness, strict demo-vs-production tenant guards, instant feature kill switches, and quota-safe batched Cloud Functions deployments.',
    ],
  },

  'satori-trailheads': {
    roleTitle: 'Lead Web Engineer & Designer',
    scope: 'Experiential Leadership & Intake Platform',
    status: 'Live in Production',
    problem: [
      'Families and young adults considering an intensive mentored experiential program arrive with high stakes and real hesitation. Satori Trailheads needed a digital presence that communicates emotional clarity and program depth—distinguishing between teen leadership cohorts (Youth Leadership Experience) and young adults navigating failure-to-launch (The Journey From Within) while showing how both follow a cohesive progression.',
      'Operationally, the team needed rich outdoor video and photography storytelling alongside a thorough two-part guardian and participant application flow—all without saddling a small organization with ongoing database administration or slow, bloated page loads.',
    ],
    roleSummary:
      'I designed and engineered the Satori Trailheads web platform end to end, translating the organization’s developmental pathways into a fast, accessible React Router v7 application deployed on Netlify.',
    roleHighlights: [
      'Structured the information architecture across core narrative pages (Philosophy, Vision, About) and dedicated program routes (The Full Itinerary, Youth Leadership Experience, The Journey From Within).',
      'Built responsive desktop mega-menu navigation and mobile dialog/accordion drawers using accessible Radix UI primitives.',
      'Engineered the two-part guardian and participant Application Inquiry workflow with Netlify Forms integration and server-side anti-spam validation.',
      'Configured automated image optimization, compressed hero video delivery, XML sitemap generation, and structured JSON-LD metadata.',
    ],
    keyDecisions: [
      {
        title: 'React Router v7 on Netlify with Edge-Friendly Caching',
        summary:
          'Built on React Router v7 with file-based routing, server loaders, and explicit Cache-Control headers. Every route emits server-rendered metadata, canonical URLs, and structured JSON-LD WebSite schema so search engines and social previews index program pathways cleanly.',
      },
      {
        title: 'Netlify Image CDN & Compressed Video Storytelling',
        summary:
          'Routed high-resolution outdoor photography through a custom imageLoader backed by Netlify Image CDN (/.netlify/images) with responsive widths and quality tuning, paired with pre-compressed hero video media so visual storytelling loads smoothly on mobile connections.',
      },
      {
        title: 'Zero-Backend Application Intake with Anti-Bot Hardening',
        summary:
          'Paired a detailed guardian-and-participant inquiry form with a static Netlify Forms detection stub (_netlify-forms.html), honeypot fields, and server-side submission timestamp validation—including an explicit compatibility path for Brave Shields—so high-signal family inquiries reach the team reliably with zero backend maintenance.',
      },
      {
        title: 'Accessible Radix UI Primitives Across Four Breakpoints',
        summary:
          'Used Radix UI NavigationMenu, Dialog, and Accordion primitives for desktop program previews and mobile drawers, guaranteeing keyboard navigation, focus trapping, and clean responsive behavior across desktop, tablet, and mobile viewports.',
      },
    ],
    outcomeSummary:
      'Delivered a calm, high-trust production platform at satoritrailheads.com that guides families from initial discovery through detailed program application with minimal operational overhead.',
    outcomeHighlights: [
      'Clear pathway separation for teen and young-adult cohorts unified under a single sequenced itinerary narrative.',
      'Spam-resistant, two-part guardian and participant intake workflow running with zero custom database infrastructure.',
      'Responsive media pipeline serving on-the-fly optimized imagery and compressed hero video across devices.',
      'Server-rendered SEO metadata, XML sitemap, and full keyboard/screen-reader accessible navigation.',
    ],
  },

  'hygraph-astro-monorepo': {
    roleTitle: 'Sole Architect & Full-Stack Developer',
    scope: 'Multi-Domain SSG Portfolio, CMS & Cloud Functions Monorepo',
    status: 'Live in Production',
    problem: [
      'Running two distinct practices—fine-art reduction printmaking and full-stack software engineering—creates a positioning conflict. Combining both into one flat site dilutes focus for art galleries and engineering hiring clients alike, yet maintaining three separate repositories duplicates design tokens, navigation, contact flows, and deployment pipelines.',
      'At the same time, the printmaking studio needed non-technical CMS publishing, instant BlurHash image placeholders, up-to-date exhibition status, and interactive community print voting—without sacrificing static-site performance or paying for always-on SSR servers.',
    ],
    roleSummary:
      'I architected and built the entire brookjacob.studio monorepo—combining Astro 7 static generation, React interactive islands, Hygraph GraphQL CMS, Firebase Hosting multi-site targets, Firestore, Cloud Functions v2, and GitHub Actions automation.',
    roleHighlights: [
      'Engineered a single Astro 7 SSG codebase that compiles and deploys into three domain-isolated Firebase Hosting sites: brookjacob.studio, printmaker.brookjacob.studio, and developer.brookjacob.studio.',
      'Built Firebase Cloud Functions v2 webhook relays for event-driven Hygraph publishing, automated Sharp + BlurHash image encoding, and Resend-powered contact inquiries.',
      'Created build-time Node.js pipelines to synchronize Hygraph PotentialPrint records with Firestore voting counters and auto-compress WebP preview assets.',
      'Crafted the Paper & Carbon light/dark design system in Tailwind CSS v4 with metric-matched fallback fonts, Radix UI primitives, and an embedded HTML5 Canvas Quantization Studio.',
    ],
    keyDecisions: [
      {
        title: 'Single Astro SSG Build Split into 3 Isolated Firebase Hosting Targets',
        summary:
          'Instead of maintaining three repositories or running SSR middleware, a post-build script (scripts/prepare-firebase-deploy.js) partitions Astro’s dist/ output into isolated dist/portal, dist/prints, and dist/code bundles with clean root-relative routes and 301 cross-domain redirects in firebase.json.',
      },
      {
        title: 'Event-Driven CMS Publishing & Automated BlurHash Cloud Functions',
        summary:
          'Two Firebase Cloud Functions v2 endpoints backed by Google Cloud Secret Manager close the CMS loop: hygraphDeployWebhook triggers GitHub Actions repository_dispatch on publish, while hygraphBlurhashWebhook downloads new print assets, computes BlurHash strings via sharp + blurhash with loop-prevention checks, and writes them back to Hygraph automatically.',
      },
      {
        title: 'Hybrid Static + Live Firestore Architecture with Daily Cron Sync',
        summary:
          'Gallery and case-study pages ship as static HTML for near-instant loads, while targeted React islands handle interactive pan/zoom inspection, community print voting (seeded at build time via scripts/sync-prints.js), and contact forms. A daily 06:00 UTC GitHub Actions cron rebuild keeps active exhibition dates synchronized with zero client-side CMS latency.',
      },
      {
        title: 'Dual-Identity Design Tokens & Zero-CLS Typography',
        summary:
          'Shared Tailwind CSS v4 design tokens adapt automatically to light (Paper) and dark (Carbon) preferences while differentiating printmaking (warm terracotta tactile focus) from software engineering (crisp blue technical focus). Metric-matched Newsreader Fallback font overrides prevent layout shift during webfont swap.',
      },
    ],
    outcomeSummary:
      'Three cohesive, domain-isolated web properties now ship atomically from a single repository—pairing effortless CMS publishing with static-site speed and live interactive capabilities.',
    outcomeHighlights: [
      '3 isolated Firebase Hosting targets (root portal, printmaker gallery, developer showcase) built and deployed in one GitHub Actions workflow.',
      'Zero-touch CMS workflow: publishing in Hygraph auto-generates BlurHash placeholders, syncs Firestore voting docs, and triggers a fresh production build.',
      'Sub-second static page loads with BlurHash canvas previews, automated WebP hover assets, and metric-matched fallback fonts.',
      'Seamless integration of live Firestore voting, Resend email inquiries, and an interactive browser-based HTML5 Canvas Quantization Studio.',
    ],
  },
};
