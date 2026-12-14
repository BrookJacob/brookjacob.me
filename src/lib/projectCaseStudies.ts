/**
 * Structured Case Study Content for Featured Software Projects
 *
 * Provides hiring-client-focused architecture narratives answering:
 * the problem, role, key technical decisions, and measurable outcomes.
 */

import type { ProjectCaseStudy } from './types';

export const PROJECT_CASE_STUDIES: Record<string, ProjectCaseStudy> = {
  'able-roadmap': {
    "roleTitle": "Lead Full-Stack & Cloud Architect",
    "scope": "Able Roadmap & Able SOE — Multi-Tenant K–12 Student Operating Experience",
    "status": "Pilot-Ready",
    "problem": [
      "Able began as Able Roadmap—a personal finance, budgeting, curriculum, gamification, and AI coaching workspace—and evolved into Able SOE (Student Operating Experience): a multi-tenant K–12 operating layer connecting students, teachers, school leaders, and district IT teams. Students arriving each morning face fragmented assignments across Google Classroom, disconnected life-skill modules, and friction they rarely know how to escalate, while teachers lack a signal-driven view of who actually needs help before class begins.",
      "Designing a single product for K–12 requires fundamentally different interfaces by grade band rather than simple permission toggles. An elementary student working primarily with one homeroom teacher needs a streamlined single-teacher Morning Brief (\"Can we talk?\"), whereas a departmentalized middle or high school student navigating six periods needs \"My Big 3\" explainable daily priorities, class-aware \"I’m Stuck\" routing, and a multi-teacher recipient picker aligned to rotating A/B bell schedules.",
      "On the infrastructure side, K–12 school districts require strong data isolation, streamlined IT onboarding, and auditable data lifecycle controls. Supporting both multi-school districts and standalone schools meant designing clean per-district storage and authentication boundaries without sacrificing rapid, repeatable provisioning.",
      "Compounding the privacy challenge, Able combines sensitive K–12 student workflows with financial literacy tools and LLM-powered coaching. Every layer—from database security rules and role-based access control to Google Classroom sync, AI prompts, and annual school-year rollovers—was engineered with K–12 student-privacy and enterprise security best practices in mind."
    ],
    "roleSummary": "I led the end-to-end architecture and engineering of Able Roadmap and the multi-tenant Able SOE platform—spanning Terraform IaC, multi-tenant cloud architecture, isolated serverless backend services, the React 19 & TypeScript SPA, Google Workspace/Classroom sync, data-lifecycle governance, and automated compliance and accessibility testing.",
    "roleHighlights": [
      "Architected a multi-tenant Google Cloud & Firebase platform pairing a central control-plane database with dedicated per-district Firestore databases, isolated Identity Platform tenants, and dedicated Cloud Storage buckets—supporting both multi-school districts and standalone \"District of One\" schools.",
      "Built the React 19, TypeScript, Vite, Radix UI, and Tailwind CSS v4 SPA featuring role-branched workflows for Students (Morning Brief, My Big 3 priorities, Start Work deep-links, Return + Replan, Check-In Requests, Courses, Budgeting, AI Coach), Teachers (Teacher Morning Brief, real-time Attention Queue, Schedule Submission), School/District Admins (anonymous telemetry rollups, Grade Bands, Experience Mode previews, Pilot Onboarding), and IT teams.",
      "Engineered physically separated serverless backend services for core school orchestration and governance, an isolated AI coaching service with automated PII redaction and structured safety guardrails, and an isolated financial integration service with application-layer token encryption and verified webhook ingestion.",
      "Designed an automated Terraform IaC and CLI provisioning pipeline that stands up each district’s isolated auth tenant, dedicated Firestore database, storage bucket, security rules release, custom subdomain routing, and initial IT admin bootstrap rapidly and repeatably.",
      "Built a deterministic Google Workspace/Classroom sync engine and timezone/DST-aware bell-schedule resolver (including rotating A/B days), paired with a typed provider abstraction and test emulation layer for end-to-end CI verification without a live Workspace domain.",
      "Implemented enterprise data-lifecycle governance driven by a CI-verified central data registry—covering automated retention sweeps, dry-run Year/Term Rollover, time-limited signed exports, verified soft-delete purging, append-only admin audit logs, and verified tenant offboarding.",
      "Authored least-privilege database and storage security rules backed by Vitest unit suites, tenancy and integration contract tests, WCAG 2.1 AA accessibility checks, bundle security scans, and Firebase Emulator rules suites."
    ],
    "keyDecisions": [
      {
        "title": "Per-District Database Isolation & Hostname-Based Tenant Routing",
        "summary": "Each district receives logical and database-level tenant isolation—including an isolated Identity Platform tenant, a dedicated native Firestore database, and a dedicated Cloud Storage bucket—provisioned via Terraform alongside automated subdomain routing. Client sessions resolve their tenant context dynamically from the district hostname, while enterprise districts with stricter contractual requirements remain supported via dedicated-environment deployment options without sacrificing streamlined default onboarding."
      },
      {
        "title": "Compact Auth Role Claims & Layered Configuration Inheritance",
        "summary": "Dedicated per-district databases eliminate cross-tenant hotspotting, support per-district IAM policies and regional residency options, and make district offboarding a clean database deletion. For multi-school RBAC, compact role claims in auth tokens handle fast rule evaluation for nearly all users, with a deterministic fallback for multi-school staff who span many buildings. Platform configuration inherits cleanly from platform defaults down through district, school, and grade-band overrides with strict schema validation."
      },
      {
        "title": "Least-Privilege Google Workspace Sync, Bell Schedules & Test Emulation",
        "summary": "Implemented least-privilege, read-only Google Classroom and Workspace sync with isolated per-tenant credentials, resilient background jobs, and content-diff upserts, paired with pure timezone/DST-aware resolvers for rotating A/B bell schedules and co-taught periods. All sync workflows run against a typed provider abstraction and automated test emulation layer so CI validates pagination, backoff handling, and roster fault recovery end to end."
      },
      {
        "title": "Deterministic Experience-Mode Classification & Stability Safeguards",
        "summary": "To branch elementary and secondary student experiences automatically from Google Classroom rosters, I built a pure, deterministic classification engine following explicit precedence from manual admin overrides down through roster analysis, grade-band defaults, and school defaults. Built-in stability safeguards prevent rapid oscillation across syncs, and admins can inspect proposed changes via dry-run previews before applying updates."
      },
      {
        "title": "Structured Morning Brief, Big 3 Check-Ins & Shared Visibility Contract",
        "summary": "Student Morning Brief readiness scales, My Big 3 daily priorities, and structured \"I’m Stuck\" / Check-In Requests use structured inputs designed to minimize sensitive free-text collection. One shared visibility contract governs both server-managed visibility lists and the student’s pre-submit \"Who will see this?\" disclosure. Direct client writes are restricted, school/district admins and IT consume only server-aggregated anonymous rollups rather than individual student check-ins, and deactivated staff are automatically removed from active visibility lists."
      },
      {
        "title": "Registry-Driven Lifecycle Governance & Year-Rollover Engine",
        "summary": "A CI-verified central data registry tracks every tenant collection, central collection, storage prefix, and managed secret so newly introduced data stores cannot bypass lifecycle policies. Automated retention sweeps, mandatory dry-run Year/Term Rollovers with per-student exceptions, time-limited signed exports, verified soft-delete purging, append-only admin audit logs, and verified tenant offboarding all iterate this central registry dynamically."
      },
      {
        "title": "Isolated AI Coaching & Financial Integration Services",
        "summary": "High-risk integrations are separated from core school orchestration into dedicated serverless services with least-privilege service accounts. The isolated AI coaching service applies automated PII redaction and structured safety guardrails prior to LLM inference, while the isolated financial integration service handles application-layer token encryption in server-only secret storage alongside verified webhook ingestion and idempotent sync handling."
      },
      {
        "title": "Sandboxed Pilot Demonstration Mode & Operational Feature Controls",
        "summary": "To support realistic district pilot demonstrations without risking production tenants, Able SOE includes a sandboxed pilot demonstration mode backed by fixture-safe synthetic data that stays strictly isolated from live school domains. Operational readiness tooling tracks live school onboarding progress directly from tenant state alongside runtime operational feature controls for safe pilot rollouts."
      }
    ],
    "outcomeSummary": "Able evolved from the Able Roadmap financial-literacy and coaching application into Able SOE—a hardened, pilot-ready multi-tenant K–12 Student Operating Experience uniting automated cloud provisioning, daily student-teacher orchestration, and auditable data governance.",
    "outcomeHighlights": [
      "Automated district and standalone-school provisioning via Terraform IaC, subdomain routing, and IT admin bootstrapping.",
      "Defense-in-depth multi-tenancy with isolated auth tenants, dedicated per-district Firestore databases, compact role claims with multi-school fallback, and least-privilege security rules.",
      "End-to-end daily K–12 orchestration connecting Student Morning Brief, My Big 3 priorities, rotating A/B bell schedules, class-scoped \"I’m Stuck\" check-ins, Teacher Attention Queues, and anonymous district rollups.",
      "Least-privilege, read-only Google Workspace/Classroom sync with isolated per-tenant credentials, resilient background jobs, and automated test emulation.",
      "Registry-driven lifecycle governance delivering automated retention sweeps, dry-run Year Rollovers, time-limited signed exports, verified soft-delete purging, and clean tenant offboarding.",
      "Physically isolated AI coaching and financial integration services featuring automated PII redaction, structured safety guardrails, application-layer token encryption, and verified webhook ingestion.",
      "Comprehensive automated verification across Vitest unit suites, tenancy and integration contract tests, WCAG 2.1 AA accessibility checks, bundle security scans, and Firebase Emulator rules suites.",
      "Sandboxed pilot demonstration mode, live school onboarding readiness tracking, and operational feature controls for controlled district rollouts."
    ]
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
