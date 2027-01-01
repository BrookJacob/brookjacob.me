/**
 * Structured Case Study Content & Static Fallback Projects
 *
 * Reads the shared JSON source (`projectCaseStudies.json`) used both as an offline/empty
 * fallback in `src/lib/hygraph.ts` and as the seed payload in `scripts/seed-case-studies.js`.
 */

import type { Project, ProjectCaseStudy } from './types';
import rawProjects from './projectCaseStudies.json';

export const DEFAULT_PROJECTS: Project[] = rawProjects as Project[];

export const PROJECT_CASE_STUDIES: Record<string, ProjectCaseStudy> = Object.fromEntries(
  DEFAULT_PROJECTS.filter((project): project is Project & { caseStudy: ProjectCaseStudy } =>
    Boolean(project.caseStudy)
  ).map((project) => [project.slug, project.caseStudy])
);
