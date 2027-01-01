import { describe, expect, it } from 'vitest';
import {
  mapCaseStudyToProject,
  parseCaseStudyListItems,
  parseCaseStudyParagraphs,
} from '../hygraph';
import type { HygraphCaseStudy } from '../types';

describe('Hygraph CaseStudy mapping', () => {
  it('parses multi-line paragraph strings and string arrays cleanly', () => {
    expect(parseCaseStudyParagraphs('First paragraph.\n\nSecond paragraph.\r\n\r\nThird.')).toEqual([
      'First paragraph.',
      'Second paragraph.',
      'Third.',
    ]);
    expect(parseCaseStudyParagraphs(['  Alpha  ', '', 'Beta'])).toEqual(['Alpha', 'Beta']);
    expect(parseCaseStudyParagraphs(null)).toEqual([]);
  });

  it('parses multi-line list items and strips optional bullet prefixes', () => {
    expect(
      parseCaseStudyListItems('- Built Terraform IaC\n* Shipped CI tests\n• Added DLP redaction\nPlain line')
    ).toEqual([
      'Built Terraform IaC',
      'Shipped CI tests',
      'Added DLP redaction',
      'Plain line',
    ]);
    expect(parseCaseStudyListItems(['Item 1', '  Item 2  '])).toEqual(['Item 1', 'Item 2']);
  });

  it('maps Hygraph CaseStudy including projectStatus -> status and nested keyDecisions', () => {
    const raw: HygraphCaseStudy = {
      id: 'cs-1',
      title: 'ABLE Roadmap & Able SOE',
      slug: 'code/able-roadmap',
      description: 'Short summary',
      longDescription: 'Long summary',
      techStack: ['React 19', 'TypeScript'],
      liveUrl: 'https://ableroadmap.com',
      githubUrl: null,
      featured: true,
      sortOrder: 1,
      roleTitle: 'Lead Full-Stack & Cloud Architect',
      scope: 'Multi-Tenant K–12 Platform',
      projectStatus: 'Pilot-Ready (Phases 0–4 Built & Verified)',
      problem: 'Paragraph one.\n\nParagraph two.',
      roleSummary: 'Led end-to-end architecture.',
      roleHighlights: '- Highlight A\n- Highlight B',
      outcomeSummary: 'Delivered pilot-ready platform.',
      outcomeHighlights: 'Outcome 1\nOutcome 2',
      keyDecisions: [
        { id: 'd-1', title: 'Single GCP Project', summary: 'Avoids manual OAuth consent.' },
      ],
    };

    const project = mapCaseStudyToProject(raw);
    expect(project.slug).toBe('able-roadmap');
    expect(project.sortOrder).toBe(1);
    expect(project.githubUrl).toBeUndefined();
    expect(project.liveUrl).toBe('https://ableroadmap.com');
    expect(project.caseStudy).toEqual({
      roleTitle: 'Lead Full-Stack & Cloud Architect',
      scope: 'Multi-Tenant K–12 Platform',
      status: 'Pilot-Ready (Phases 0–4 Built & Verified)',
      problem: ['Paragraph one.', 'Paragraph two.'],
      roleSummary: 'Led end-to-end architecture.',
      roleHighlights: ['Highlight A', 'Highlight B'],
      keyDecisions: [
        { title: 'Single GCP Project', summary: 'Avoids manual OAuth consent.' },
      ],
      outcomeSummary: 'Delivered pilot-ready platform.',
      outcomeHighlights: ['Outcome 1', 'Outcome 2'],
    });
  });

  it('leaves caseStudy undefined when no structured fields or local fallback exist', () => {
    const raw: HygraphCaseStudy = {
      id: 'cs-4',
      title: 'Image Quantization',
      slug: 'image-quantization',
      description: 'Interactive studio',
      longDescription: 'Full studio overview.',
      techStack: ['TypeScript'],
      githubUrl: 'https://github.com/brookjacob/brookjacob.me',
      featured: true,
      sortOrder: 4,
      keyDecisions: [],
    };

    const project = mapCaseStudyToProject(raw);
    expect(project.slug).toBe('image-quantization');
    expect(project.caseStudy).toBeUndefined();
    expect(project.longDescription).toBe('Full studio overview.');
  });
});
