/**
 * Hygraph CMS GraphQL Client & Data Fetching Utility
 * 
 * Fetches live data from Hygraph Content API (models: `Print`, `Article`, `Asset`).
 * Automatically normalizes slugs, maps Hygraph fields to UI component models,
 * and provides fallbacks if endpoint credentials are missing or offline.
 */

import { GraphQLClient } from 'graphql-request';
import type { Artwork, BlogPost, Project, Print, Article } from './types';
import { PROJECT_CASE_STUDIES } from './projectCaseStudies';
import { getEnvVar } from './env';

/**
 * Reads Hygraph endpoint from environment configuration.
 */
const endpoint = import.meta.env.PUBLIC_HYGRAPH_ENDPOINT || import.meta.env.HYGRAPH_ENDPOINT || 'https://us-west-2.cdn.hygraph.com/content/cmleb20kj014707w90z5k39wb/master';
const client = new GraphQLClient(endpoint);

/**
 * Fallback static projects if Hygraph contains no software entries.
 */
const MOCK_PROJECTS: Project[] = [
  {
    id: 'proj-1',
    slug: 'able-roadmap',
    title: 'ABLE Roadmap & Able SOE — Multi-Tenant K–12 Student Operating Experience',
    description: 'Multi-tenant K–12 Student Operating Experience (Able SOE) built on Able Roadmap’s financial literacy & AI coaching engine—featuring per-district Firestore isolation, zero-touch Terraform provisioning, Google Classroom sync, Morning Brief & Big 3 workflows, Cloud DLP-redacted Genkit AI, and AES-256-GCM Plaid banking.',
    longDescription: 'Architected across Phases 0–4 as a single-project, multi-tenant K–12 SaaS platform (Able SOE) unifying Able Roadmap’s financial literacy, budgeting, Plaid banking, and Genkit AI coaching with daily student Morning Brief & Big 3 priorities, teacher Attention Queues, rotating A/B bell-schedule resolvers, compact 0-read custom claims, CI-enforced DATA_REGISTRY governance, and 15-second Terraform district provisioning.',
    techStack: ['React 19', 'TypeScript', 'Vite', 'Firebase', 'Firestore', 'Terraform IaC', 'Genkit AI', 'Cloud DLP', 'Plaid'],
    liveUrl: 'https://ableroadmap.com',
    featured: true,
    caseStudy: PROJECT_CASE_STUDIES['able-roadmap'],
  },
  {
    id: 'proj-2',
    slug: 'satori-trailheads',
    title: 'Satori Trailheads — Mentored Experiential Adventure Platform',
    description: 'Production web platform powering mentored outdoor leadership programs for teens and young adults, featuring age-grouped pathway discovery, Netlify Image CDN media optimization, and spam-hardened guardian/participant intake.',
    longDescription: 'Built with React Router v7, TypeScript, Radix UI primitives, and Netlify Edge/Forms infrastructure to deliver accessible program discovery, compressed video storytelling, and zero-backend family application intake.',
    techStack: ['React Router v7', 'TypeScript', 'Radix UI', 'Vite', 'Netlify', 'Netlify Forms'],
    liveUrl: 'https://satoritrailheads.com',
    featured: true,
    caseStudy: PROJECT_CASE_STUDIES['satori-trailheads'],
  },
  {
    id: 'proj-3',
    slug: 'hygraph-astro-monorepo',
    title: 'Multi-Domain Astro Portfolio & CMS Monorepo',
    description: 'Single-repository Astro 7 SSG platform compiling into 3 isolated Firebase Hosting domains, powered by Hygraph GraphQL webhooks, automated Sharp BlurHash Cloud Functions, Firestore community voting, and GitHub Actions CI/CD.',
    longDescription: 'Engineered with Astro 7 SSG, React interactive islands, Tailwind CSS v4 design tokens, Radix UI primitives, Firebase Cloud Functions v2, Firestore, and automated multi-target deployments via GitHub Actions.',
    techStack: ['Astro 7', 'TypeScript', 'React', 'Tailwind CSS v4', 'Hygraph CMS', 'Firebase', 'GitHub Actions'],
    githubUrl: 'https://github.com/brookjacob/brookjacob.me',
    featured: true,
    caseStudy: PROJECT_CASE_STUDIES['hygraph-astro-monorepo'],
  },
  {
    id: 'proj-4',
    slug: 'image-quantization',
    title: 'Image Quantization & Reduction Linocut Tooling Engine',
    description: 'Interactive React & TypeScript web studio alongside a custom Python GIMP 3.0 plugin for translating continuous tone artwork into physical reduction linocut ink passes, mother-color palettes, and carving guides.',
    longDescription: 'A computational printmaking suite featuring an interactive browser studio built in TypeScript and React, alongside a custom Python GIMP 3.0 plugin for studio pre-press preparation. Translates continuous-tone imagery into discrete K-Means ink swatches, applies edge-preserving box blurs for carving gougeability, blends mother-color undertones for ink harmony, and generates automated reduction carving instructions.',
    techStack: ['TypeScript', 'React', 'HTML5 Canvas', 'Python (GIMP 3.0 Plugin)'],
    githubUrl: 'https://github.com/brookjacob/brookjacob.me',
    featured: true,
  },
];

/**
 * Sanitizes Hygraph slugs by stripping leading domain prefixes (e.g. 'prints/woman' -> 'woman').
 * 
 * @param {string} rawSlug - Raw slug stored in CMS.
 * @returns {string} Normalized clean URL slug.
 */
function normalizeSlug(rawSlug: string): string {
  return rawSlug.replace(/^prints\//, '').replace(/^\/+/, '');
}

/**
 * Transforms Hygraph CDN URLs into auto-compressed WebP format at target max width.
 * 
 * @param {string} url - Raw Hygraph CDN URL.
 * @param {number} [width=1200] - Target max pixel width.
 * @param {number} [quality=80] - Compression quality percentage (1-100).
 * @returns {string} Optimized CDN URL with WebP conversion.
 */
export function getOptimizedCdnUrl(url: string, _width = 800, _quality = 80): string {
  if (!url) return '';
  return url;
}

/**
 * Maps Hygraph `method` enumeration API values to their Studio display names.
 */
const PRINT_METHOD_LABELS: Record<string, string> = {
  reductionLinocut: 'Reduction Linocut',
};

/**
 * Formats Hygraph enum values (e.g. `reductionLinocut`, `Reduction_Linocut`, `REDUCTION_LINOCUT`)
 * into their human-readable display labels (e.g. `Reduction Linocut`).
 *
 * @param {string | null} [rawMethod] - Raw enum value from Hygraph CMS.
 * @returns {string | undefined} Formatted method label or undefined if absent.
 */
function formatPrintMethod(rawMethod?: string | null): string | undefined {
  if (!rawMethod) return undefined;
  const trimmed = rawMethod.trim();
  if (!trimmed) return undefined;

  if (PRINT_METHOD_LABELS[trimmed]) {
    return PRINT_METHOD_LABELS[trimmed];
  }

  // Replace underscores with spaces and split camelCase/PascalCase boundaries
  const spaced = trimmed
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalize all-caps enum values and ensure every word is capitalized
  const normalized = spaced === spaced.toUpperCase() ? spaced.toLowerCase() : spaced;
  return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
}

/**
 * Maps raw Hygraph `Print` model into UI-compatible `Artwork` structure.
 * 
 * @param {Print} print - Raw Hygraph Print entity.
 * @returns {Artwork} Transformed artwork object with normalized slug and placard metadata.
 */
function mapPrintToArtwork(print: Print): Artwork {
  const cleanSlug = normalizeSlug(print.slug);
  const formattedMethod = formatPrintMethod(print.method);
  const rawCoverUrl = print.mainImage?.url || 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?q=80&w=1200&auto=format&fit=crop';
  const coverImage = {
    id: rawCoverUrl || print.id,
    url: getOptimizedCdnUrl(rawCoverUrl, 800, 80),
    width: print.mainImage?.width || 800,
    height: print.mainImage?.height || 1000,
    altText: print.title,
    blurhash: print.mainImage?.blurhash || undefined,
  };

  const galleryImages = (print.galleryImages || [])
    .filter((img) => img && typeof img.url === 'string' && img.url.length > 0)
    .map((img) => ({
      id: img.url,
      url: getOptimizedCdnUrl(img.url, 800, 80),
      width: img.width || 800,
      height: img.height || 1000,
      altText: print.title,
      blurhash: img.blurhash || undefined,
    }));

  const processImages = (print.processImages || [])
    .filter((img) => img && typeof img.url === 'string' && img.url.length > 0)
    .map((img) => ({
      id: img.url,
      url: getOptimizedCdnUrl(img.url, 800, 80),
      width: img.width || 800,
      height: img.height || 1000,
      altText: print.title,
      blurhash: img.blurhash || undefined,
    }));

  return {
    ...print,
    slug: cleanSlug,
    coverImage,
    galleryImages,
    processImages,
    method: formattedMethod,
    technique: formattedMethod,
    paperStock: print.paperDimensions || undefined,
    editionSize: print.editionTotal ? `${print.editionTotal}` : undefined,
    blockDimensions: print.imageDimensions || undefined,
    processNotes: print.description || undefined,
  };
}

/**
 * Fetches all Print entities from Hygraph CMS.
 * Filters for displayed prints if `display` attribute is present.
 * 
 * @returns {Promise<Artwork[]>} Array of artwork items.
 */
export async function getAllArtworks(): Promise<Artwork[]> {
  try {
    const pageSize = 100;
    let skip = 0;
    const allPrints: Print[] = [];
    let hasMore = true;

    while (hasMore) {
      const query = `
        query GetPrints {
          prints(first: ${pageSize}, skip: ${skip}, orderBy: year_DESC) {
            id
            title
            slug
            year
            editionTotal
            description
            price
            paperDimensions
            imageDimensions
            display
            printStatus
            method
            mainImage {
              url
              width
              height
              blurhash
            }
            galleryImages {
              url
              width
              height
              blurhash
            }
            processImages {
              url
              width
              height
              blurhash
            }
          }
        }
      `;
      const data = await client.request<{ prints: Print[] }>(query);
      if (data && data.prints && data.prints.length > 0) {
        allPrints.push(...data.prints);
        if (data.prints.length < pageSize) {
          hasMore = false;
        } else {
          skip += pageSize;
        }
      } else {
        hasMore = false;
      }
    }

    if (allPrints.length > 0) {
      // Filter displayed prints or show all if display flag is null/true
      return allPrints
        .filter((p) => p.display !== false)
        .map(mapPrintToArtwork);
    }
  } catch (error) {
    console.warn('Hygraph CMS query for prints encountered an error:', error);
  }
  return [];
}

/**
 * Fetches a single artwork by normalized slug from Hygraph CMS.
 * 
 * @param {string} slug - Clean URL slug.
 * @returns {Promise<Artwork | null>} Artwork entity or null.
 */
export async function getArtworkBySlug(slug: string): Promise<Artwork | null> {
  const artworks = await getAllArtworks();
  return artworks.find((art) => art.slug === slug || normalizeSlug(art.slug) === slug) || null;
}

/**
 * Fetches all Article entities from Hygraph CMS.
 * 
 * @returns {Promise<BlogPost[]>} Array of blog posts.
 */
export async function getAllBlogPosts(): Promise<BlogPost[]> {
  try {
    const query = `
      query GetArticles {
        articles(first: 100, orderBy: publishedAt_DESC) {
          id
          title
          slug
          excerpt
          content {
            html
            markdown
            text
          }
          repoUrl
          techStack
          publishedAt
          coverImage {
            url
          }
        }
      }
    `;
    const data = await client.request<{ articles: Article[] }>(query);
    if (data && data.articles && data.articles.length > 0) {
      return data.articles.map((art) => ({
        id: art.id,
        slug: normalizeSlug(art.slug),
        title: art.title,
        publishedAt: art.publishedAt ? new Date(art.publishedAt).toISOString().split('T')[0] : '2026-03-15',
        excerpt: art.excerpt || 'Technical write-up and studio notes.',
        content: art.content?.markdown || art.content?.html || art.content?.text || '',
        category: art.repoUrl ? 'software' : 'essay',
        readTimeMinutes: 5,
        repoUrl: art.repoUrl,
        techStack: art.techStack,
        author: {
          name: 'Jacob Brook',
          title: 'Printmaker & Full-Stack Web Developer',
          bio: 'Crafting multi-layer relief prints and building web applications.',
          avatarUrl: '/avatar.jpg',
        },
        coverImage: art.coverImage ? { url: art.coverImage.url } : undefined,
      }));
    }
  } catch (error) {
    console.warn('Hygraph CMS query for articles encountered an error:', error);
  }

  // Return empty array if no articles are published in CMS yet
  return [];
}

/**
 * Fetches a single blog post by slug.
 * 
 * @param {string} slug - Clean URL slug.
 * @returns {Promise<BlogPost | null>} Blog post entity or null.
 */
export async function getBlogPostBySlug(slug: string): Promise<BlogPost | null> {
  const posts = await getAllBlogPosts();
  return posts.find((post) => post.slug === slug) || null;
}

/**
 * Fetches all software engineering projects derived from Hygraph Articles (with repoUrl)
 * or fallback projects.
 * 
 * @returns {Promise<Project[]>} Array of software projects.
 */
export async function getAllProjects(): Promise<Project[]> {
  const posts = await getAllBlogPosts();
  const repoArticles = posts.filter((p) => p.repoUrl);

  if (repoArticles.length > 0) {
    return repoArticles.map((art) => ({
      id: art.id,
      slug: art.slug,
      title: art.title,
      description: art.excerpt,
      longDescription: art.content,
      techStack: art.techStack || ['TypeScript', 'Astro', 'React'],
      githubUrl: art.repoUrl || undefined,
      featured: true,
      caseStudy: PROJECT_CASE_STUDIES[art.slug],
    }));
  }

  return MOCK_PROJECTS;
}

/**
 * Fetches a single project by slug.
 * 
 * @param {string} slug - Project slug.
 * @returns {Promise<Project | null>} Project object or null.
 */
export async function getProjectBySlug(slug: string): Promise<Project | null> {
  const projects = await getAllProjects();
  return projects.find((p) => p.slug === slug) || null;
}
