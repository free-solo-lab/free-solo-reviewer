import type { Finding, Scenario } from './model.js';
import { overlaps } from './sequence.js';
import { inAllLanguages } from './i18n.js';

/**
 * A scenario description is written as Markdown sections: goal, flow, behavior change, errors
 * and limitations. For review they are read in another order: what changes and what may go
 * wrong first, why and how it works after. Headings come in English or in the review language.
 */
export type SectionKind = 'change' | 'risks' | 'goal' | 'flow' | 'other';
export interface DescriptionSection {
  kind: SectionKind;
  /** The heading as written, for sections the interface does not know. */
  title: string;
  text: string;
}
// The headings the model is asked for, and the labels the interface shows, in every language.
const headings = (...texts: string[]) =>
  new Set(texts.flatMap(inAllLanguages).map((text) => text.toLowerCase()));
const kinds: [SectionKind, Set<string>][] = [
  ['change', headings('Behavior change', 'Behaviour change', 'What changes')],
  ['risks', headings('Errors and limitations', 'Risks and limitations', 'Limitations')],
  ['goal', headings('Goal', 'Purpose')],
  ['flow', headings('Flow', 'How it works')],
];
const order: SectionKind[] = ['change', 'risks', 'goal', 'flow', 'other'];

/** The sections of a description in reading order, or null when it has no headings. */
export function descriptionSections(summary: string): DescriptionSection[] | null {
  const sections: DescriptionSection[] = [];
  let current: DescriptionSection | null = null;
  for (const line of summary.split('\n')) {
    const heading = /^#{2,4}\s+(.+?)\s*:?\s*$/.exec(line);
    if (heading) {
      const title = heading[1];
      current = {
        kind: kinds.find(([, names]) => names.has(title.toLowerCase()))?.[0] ?? 'other',
        title,
        text: '',
      };
      sections.push(current);
    } else if (current) current.text += `${line}\n`;
    else if (line.trim()) return null;
  }
  const filled = sections
    .map((section) => ({ ...section, text: section.text.trim() }))
    .filter((section) => section.text);
  if (!filled.length) return null;
  return filled.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

const rank = { high: 0, medium: 1, low: 2, info: 3 } as const;
/** Remarks that point into the code of the scenario, the most severe first. */
export function scenarioFindings(scenario: Scenario, findings: Finding[]): Finding[] {
  const refs = [...scenario.evidence, ...scenario.steps.flatMap((step) => step.evidence)];
  return findings
    .filter((finding) => finding.evidence.some((ref) => refs.some((own) => overlaps(ref, own))))
    .sort((a, b) => rank[a.severity] - rank[b.severity]);
}
