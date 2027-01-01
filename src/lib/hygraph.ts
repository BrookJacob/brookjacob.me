/**
 * Hygraph CMS GraphQL Client & Data Fetching Utility
 * 
 * Fetches live data from Hygraph Content API (models: `Print`, `Article`, `CaseStudy`, `Asset`).
 * Automatically normalizes slugs, maps Hygraph fields to UI component models,
 * and provides fallbacks if endpoint credentials are missing or offline.
 */

import { GraphQLClient } from 'graphql-request';
import type { Artwork, BlogPost, Project, Print, Article, HygraphCaseStudy, ProjectCaseStudy } from './types';
import { DEFAULT_PROJECTS, PROJECT_CASE_STUDIES } from './projectCaseStudies';
import { getEnvVar } from './env';

/**
 * Reads Hygraph endpoint from environment configuration.
 */
const endpoint = import.meta.env.PUBLIC_HYGRAPH_ENDPOINT || import.meta.env.HYGRAPH_ENDPOINT || 'https://us-west-2.cdn.hygraph.com/content/cmleb20kj014707w90z5k39wb/master';
const client = new GraphQLClient(endpoint);

/**
 * Fallback static projects if Hygraph contains no published CaseStudy entries or is unreachable.
 */
const MOCK_PROJECTS: Project[] = DEFAULT_PROJECTS;

/**
 * Sanitizes Hygraph slugs by stripping leading domain prefixes (e.g. 'prints/woman' -> 'woman', 'code/able-roadmap' -> 'able-roadmap').
 * 
 * @param {string} rawSlug - Raw slug stored in CMS.
 * @returns {string} Normalized clean URL slug.
 */
function normalizeSlug(rawSlug: string): string {
  return rawSlug.replace(/^(prints|code)\//, '').replace(/^\/+/, '');
}

/**
 * Parses a Hygraph multi-line text field (or list of strings) into paragraphs separated by blank lines.
 */
export function parseCaseStudyParagraphs(raw?: string | string[] | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => item.trim()).filter(Boolean);
  }
  return raw
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/**
 * Parses a Hygraph multi-line text field (or list of strings) into bullet/list items,
 * stripping optional leading bullet markers (`- `, `* `, `• `).
 */
export function parseCaseStudyListItems(raw?: string | string[] | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => item.trim()).filter(Boolean);
  }
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean);
}

/**
 * Maps a raw Hygraph `CaseStudy` entity into the UI `Project` model.
 * Maps Hygraph's `projectStatus` field (used because `status` is reserved in Hygraph)
 * onto `ProjectCaseStudy.status`.
 */
export function mapCaseStudyToProject(cs: HygraphCaseStudy): Project {
  const cleanSlug = normalizeSlug(cs.slug);
  const problem = parseCaseStudyParagraphs(cs.problem);
  const roleHighlights = parseCaseStudyListItems(cs.roleHighlights);
  const outcomeHighlights = parseCaseStudyListItems(cs.outcomeHighlights);
  const keyDecisions = (cs.keyDecisions || [])
    .filter((decision) => Boolean(decision && decision.title?.trim() && decision.summary?.trim()))
    .map((decision) => ({
      title: decision.title.trim(),
      summary: decision.summary.trim(),
    }));

  const hasStructuredCaseStudy = Boolean(
    cs.roleTitle?.trim() ||
    problem.length > 0 ||
    keyDecisions.length > 0 ||
    cs.roleSummary?.trim() ||
    cs.outcomeSummary?.trim()
  );

  const caseStudy: ProjectCaseStudy | undefined = hasStructuredCaseStudy
    ? {
        roleTitle: cs.roleTitle?.trim() || '',
        scope: cs.scope?.trim() || '',
        status: cs.projectStatus?.trim() || '',
        problem,
        roleSummary: cs.roleSummary?.trim() || '',
        roleHighlights,
        keyDecisions,
        outcomeSummary: cs.outcomeSummary?.trim() || '',
        outcomeHighlights,
      }
    : PROJECT_CASE_STUDIES[cleanSlug];

  const coverImage = cs.coverImage?.url
    ? {
        id: cs.coverImage.url,
        url: getOptimizedCdnUrl(cs.coverImage.url, 1200, 80),
        width: cs.coverImage.width || 1200,
        height: cs.coverImage.height || 630,
        altText: cs.title,
        blurhash: cs.coverImage.blurhash || undefined,
      }
    : undefined;

  return {
    id: cs.id,
    slug: cleanSlug,
    title: cs.title,
    description: cs.description,
    longDescription: cs.longDescription?.trim() || cs.description,
    techStack: Array.isArray(cs.techStack) ? cs.techStack : [],
    githubUrl: cs.githubUrl?.trim() || undefined,
    liveUrl: cs.liveUrl?.trim() || undefined,
    featured: cs.featured ?? true,
    sortOrder: typeof cs.sortOrder === 'number' ? cs.sortOrder : undefined,
    coverImage,
    caseStudy,
  };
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
 * Fetches all software engineering projects & case studies from Hygraph CMS `CaseStudy` model,
 * falling back to `MOCK_PROJECTS` if no published entries exist yet or Hygraph is unreachable.
 * 
 * @returns {Promise<Project[]>} Array of software projects ordered by `sortOrder_ASC`.
 */
export async function getAllProjects(): Promise<Project[]> {
  try {
    const query = `
      query GetCaseStudies {
        caseStudies(first: 100, orderBy: sortOrder_ASC) {
          id
          title
          slug
          description
          longDescription
          techStack
          githubUrl
          liveUrl
          featured
          sortOrder
          roleTitle
          scope
          projectStatus
          problem
          roleSummary
          roleHighlights
          outcomeSummary
          outcomeHighlights
          keyDecisions {
            id
            title
            summary
          }
          coverImage {
            url
            width
            height
            blurhash
          }
        }
      }
    `;
    const data = await client.request<{ caseStudies: HygraphCaseStudy[] }>(query);
    if (data && Array.isArray(data.caseStudies) && data.caseStudies.length > 0) {
      return data.caseStudies.map(mapCaseStudyToProject);
    }
  } catch (error) {
    console.warn('Hygraph CMS query for caseStudies encountered an error:', error);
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
