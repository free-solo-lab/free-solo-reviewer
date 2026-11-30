import { createHash } from 'node:crypto';
import { z } from 'zod';
import { renderPrompt, type PromptOverrides } from '../shared/prompt-templates.js';
import type { ChangeUnit } from '../shared/change-units.js';
import type { ChangeCard, InterfaceOverview } from '../shared/model.js';

const answer = z.object({
  summary: z.string(),
  changes: z.array(
    z.object({
      title: z.string(),
      text: z.string(),
      details: z.string(),
      risk: z.enum(['none', 'check', 'high']),
      units: z.array(z.string()),
    }),
  ),
});
export const interfaceSchema = z.toJSONSchema(answer);
/** The prompt stays one short turn: long diffs are cut, their cards still say what they do. */
const MAX_CHARS = 60_000;
const MAX_LINES = 40;

/** The interface units of a review that have a card, in the order of the cards. */
export function interfaceUnits(units: ChangeUnit[], cards: ChangeCard[]) {
  const byId = new Map(cards.filter((card) => card.ui).map((card) => [card.id, card]));
  return units.flatMap((unit) => {
    const card = unit.ui ? byId.get(unit.key) : undefined;
    return card ? [{ unit, card }] : [];
  });
}

export function interfacePrompt(
  items: ReturnType<typeof interfaceUnits>,
  overrides: PromptOverrides = {},
) {
  const total = items.reduce((n, { unit }) => n + unit.diff.join('\n').length, 0);
  const changes = items
    .map(({ unit, card }, i) => {
      const diff = total > MAX_CHARS ? unit.diff.slice(0, MAX_LINES) : unit.diff;
      return `### U${i + 1} ${unit.evidence.path} · ${unit.name}\nDescription: ${card.text}\n${diff.join('\n')}`;
    })
    .join('\n\n');
  return renderPrompt('interface', { changes }, overrides);
}

/** The model's answer as changes with their source lines; unknown unit ids are dropped. */
export function parseInterface(
  value: unknown,
  items: ReturnType<typeof interfaceUnits>,
): InterfaceOverview | undefined {
  const parsed = answer.safeParse(value);
  if (!parsed.success) return undefined;
  const changes = parsed.data.changes
    .map((change) => {
      const own = change.units
        .map((id) => items[Number(id.replace(/^U/, '')) - 1])
        .filter((item) => !!item);
      return {
        id: createHash('sha256')
          .update(own.map(({ unit }) => unit.key).join('\n') || change.title)
          .digest('hex')
          .slice(0, 16),
        title: change.title.trim(),
        text: change.text.trim(),
        details: change.details.trim(),
        risk: change.risk,
        evidence: own.map(({ unit }) => unit.evidence),
      };
    })
    .filter((change) => change.title);
  return { summary: parsed.data.summary.trim(), changes };
}
