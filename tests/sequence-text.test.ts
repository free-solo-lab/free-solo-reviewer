import { describe, expect, it } from 'vitest';
import { participantLines } from '../web/sequence-text';

describe('participant names on diagrams', () => {
  it('keeps short names on one line', () => {
    expect(participantLines('ChecksumManager')).toEqual(['ChecksumManager']);
  });
  it('breaks between parts of a qualified name, then between CamelCase words', () => {
    expect(participantLines('UUID.randomUUID().toString')).toEqual([
      'UUID.randomUUID().',
      'toString',
    ]);
    expect(participantLines('ProviderObjectChangeCDCEventHandler')).toEqual([
      'ProviderObjectChange',
      'CDCEventHandler',
    ]);
  });
  it('shortens a name that needs more than two lines', () => {
    const lines = participantLines('VeryLongServiceNameThatKeepsGoingAndGoingForeverAndEver');
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
  });
});
