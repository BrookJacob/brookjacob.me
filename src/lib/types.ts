/**
 * Hygraph CMS Domain Type Definitions
 * 
 * Defines TypeScript interfaces matching Hygraph CMS models (`Print`, `Article`, `Asset`).
 */

/**
 * Image Asset interface from Hygraph Asset model.
 */
export interface CMSImage {
  id?: string;
  url: string;
  width?: number;
  height?: number;
  altText?: string;
  blurhash?: string;
}

/**
 * Print Model matching Hygraph 'Print' schema.
 */
export interface Print {
  id: string;
  slug: string;
  title: string;
  year: number;
  editionTotal: number;
  description?: string | null;
  price?: number | null;
  paperDimensions?: string | null;
  imageDimensions?: string | null;
  display?: boolean;
  printStatus?: string;
  method?: string | null;
  mainImage: CMSImage;
  galleryImages?: CMSImage[] | null;
  processImages?: CMSImage[] | null;
  codeCaseStudySlug?: string;
}

/**
 * Legacy/UI compatibility alias for Print artwork entities.
 */
export interface Artwork extends Print {
  technique?: string;
  paperStock?: string;
  editionSize?: string;
  blockDimensions?: string;
  processNotes?: string;
  coverImage: CMSImage;
}

/**
 * Article Model matching Hygraph 'Article' schema.
 */
export interface Article {
  id: string;
  slug: string;
  title: string;
  excerpt?: string | null;
  content: {
    html?: string;
    markdown?: string;
    text?: string;
  };
  repoUrl?: string | null;
  techStack?: string[] | null;
  publishedAt?: string;
  coverImage?: CMSImage | null;
}

/**
 * Legacy/UI compatibility alias for Article post entities.
 */
export interface BlogPost {
  id: string;
  slug: string;
  title: string;
  publishedAt: string;
  excerpt: string;
  content: string;
  category: 'printmaking' | 'software' | 'essay';
  readTimeMinutes: number;
  repoUrl?: string | null;
  techStack?: string[] | null;
  author: Author;
  coverImage?: CMSImage;
}

/**
 * Structured architectural decision entry for project case studies.
 */
export interface ProjectDecision {
  title: string;
  summary: string;
}

/**
 * Structured case study content answering the core questions hiring clients ask:
 * the problem, role, key architectural decisions, and measurable outcome.
 */
export interface ProjectCaseStudy {
  roleTitle: string;
  scope: string;
  status: string;
  problem: string[];
  roleSummary: string;
  roleHighlights: string[];
  keyDecisions: ProjectDecision[];
  outcomeSummary: string;
  outcomeHighlights: string[];
}

/**
 * CaseStudyDecision Component matching Hygraph 'CaseStudyDecision' schema.
 */
export interface HygraphCaseStudyDecision {
  id?: string;
  title: string;
  summary: string;
}

/**
 * CaseStudy Model matching Hygraph 'CaseStudy' schema.
 * Note: Hygraph uses `projectStatus` because `status` is a reserved keyword.
 */
export interface HygraphCaseStudy {
  id: string;
  title: string;
  slug: string;
  description: string;
  longDescription?: string | null;
  techStack?: string[] | null;
  githubUrl?: string | null;
  liveUrl?: string | null;
  featured?: boolean | null;
  sortOrder?: number | null;
  coverImage?: CMSImage | null;
  roleTitle?: string | null;
  scope?: string | null;
  projectStatus?: string | null;
  problem?: string | string[] | null;
  roleSummary?: string | null;
  roleHighlights?: string | string[] | null;
  keyDecisions?: HygraphCaseStudyDecision[] | null;
  outcomeSummary?: string | null;
  outcomeHighlights?: string | string[] | null;
}

/**
 * Software Engineering Project domain model.
 */
export interface Project {
  id: string;
  slug: string;
  title: string;
  description: string;
  longDescription: string;
  techStack: string[];
  githubUrl?: string;
  liveUrl?: string;
  featured?: boolean;
  sortOrder?: number;
  coverImage?: CMSImage;
  relatedPrintSlugs?: string[];
  caseStudy?: ProjectCaseStudy;
}

/**
 * Author profile metadata.
 */
export interface Author {
  name: string;
  title: string;
  bio: string;
  avatarUrl: string;
}

/**
 * Museum Placard metadata payload format for artwork detail views.
 */
export interface MuseumPlacardData {
  slug?: string;
  title: string;
  year: number;
  method?: string;
  paperStock?: string;
  editionSize?: string;
  blockDimensions?: string;
  price?: number | null;
  processNotes?: string;
  processImages?: CMSImage[] | null;
  codeCaseStudySlug?: string;
}

/**
 * Exhibition Show Category status.
 */
export type ShowCategory = 'current' | 'upcoming' | 'past';

/**
 * Gallery and Exhibition Show record for the artist's bio and CV.
 */
export interface ExhibitionShow {
  id: string;
  title: string;
  venue: string;
  location: string;
  startDate: string; // ISO format: YYYY-MM-DD
  endDate: string;   // ISO format: YYYY-MM-DD
  reception?: string; // Optional opening reception note or date
  url?: string;      // Gallery or exhibition website
  note?: string;     // e.g. "Juried Group Exhibition", "Solo Show", "Print Invitational"
  printSlugs?: string[]; // Optional slugs of prints featured in this exhibition
}

