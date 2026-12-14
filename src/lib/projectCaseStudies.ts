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
    scope: 'Multi-Tenant K–12 EdTech SaaS & IaC Platform',
    status: 'Pilot-Ready (Phases 0–4 Built)',
    problem: [
      'School districts need student readiness, check-in, and life-skill tooling that integrates with Google Classroom and Workspace while honoring strict student-data privacy expectations (FERPA, CA SOPIPA, NY Ed Law 2-d). At the same time, K–12 product workflows branch fundamentally by grade band: an elementary student with one homeroom teacher needs a completely different experience than a high school student navigating six classes.',
      'From an infrastructure standpoint, the obvious way to isolate school districts—spinning up a separate Google Cloud project per district—breaks zero-touch onboarding. Because Google shut down the programmatic OAuth consent-screen API (IAP OAuth Admin API) in March 2026, per-district GCP projects would force manual console configuration and OAuth review for every single district.',
    ],
    roleSummary:
      'I led the end-to-end architecture and rebuild of Able (Able SOE), spanning cloud infrastructure, multi-tenant data isolation, frontend role-branched workflows, backend Cloud Functions, and automated compliance verification.',
    roleHighlights: [
      'Architected a single-project, multi-tenant Google Cloud & Firebase platform with zero-touch Terraform provisioning for school districts and independent schools.',
      'Built the React 19, TypeScript, and Vite SPA with role-branched experiences for students, teachers, school administrators, and district IT teams.',
      'Engineered Firebase Cloud Functions across core tenancy/governance, Google Workspace & Classroom sync, Plaid financial literacy integration, and Zod-validated Firebase Genkit AI coaching.',
      'Authored strict zero-trust Firestore & Storage Security Rules backed by emulator regression suites, automated WCAG 2.1 AA accessibility checks, and bundle security scans.',
    ],
    keyDecisions: [
      {
        title: 'Single GCP Project + Native Identity Platform Multi-Tenancy',
        summary:
          'Rather than creating a GCP project per district, Able runs on one Identity Platform project with a single verified OAuth consent screen and provisions an isolated Identity Platform tenant (google_identity_platform_tenant) plus automated authorized subdomain per district via Terraform. Districts that contractually require a dedicated GCP project remain supported via an opt-in enterprise escape hatch without compromising default zero-touch onboarding.',
      },
      {
        title: 'Per-District Native Firestore Databases & Storage Buckets',
        summary:
          'Each district gets its own dedicated Firestore database (dist-<slug>) and Cloud Storage bucket rather than a shared database filtered by tenant ID. This eliminates cross-tenant hotspotting, enables per-district IAM Conditions and optional regional data residency or CMEK, and makes district offboarding a clean database deletion rather than a fragile filtered row-delete.',
      },
      {
        title: 'Deterministic Experience-Mode Classification & Zero Free-Text Pilot Privacy',
        summary:
          'To branch elementary (single_teacher) and secondary (multi_teacher) UX automatically from Google Classroom rosters, I built a pure, zero-I/O classifier with specials-course exclusion, 2-sync anti-flapping stability, and dry-run previews. Morning Brief and Check-In Requests intentionally eliminate free-text fields to remove unstructured minor-PII liability, and share a single resolveVisibility() contract between backend writes and pre-submit student disclosures.',
      },
      {
        title: 'Central Data-Map Registry & Cursor-Resumable Governance',
        summary:
          'A single typed DATA_REGISTRY declares every tenant collection, storage prefix, and secret. Retention sweeps, scoped person exports (delivered via 15-minute signed URLs), soft-delete/purge flows, and tenant offboarding iterate this registry dynamically—enforced by a CI completeness test that fails builds if any new Firestore collection goes unregistered.',
      },
    ],
    outcomeSummary:
      'Able moved from a single-tenant concept into a hardened, pilot-ready K–12 platform spanning Phases 0–4—combining multi-tenant infrastructure, Google Classroom sync, student readiness & teacher attention queues, and enterprise data governance.',
    outcomeHighlights: [
      'Zero-touch district provisioning in ~15 seconds via Terraform IaC, Cloud DNS CNAME automation, and admin bootstrap scripts.',
      'Automated CI verification covering Vitest unit tests, WCAG 2.1 AA (vitest-axe) checks, bundle security scans, and 5 Firestore Security Rules emulator suites.',
      'Server-isolated Plaid financial integration and App-Check-protected Genkit AI flows with strict Zod schemas and PII-free structured logging.',
      'Instant operational controls including computed 7-step school onboarding readiness, demo-vs-production guards, and zero-deploy feature kill switches.',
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
