import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Gaps, splitGaps } from '../web/components';

describe('analysis gaps', () => {
  const gaps = [
    'apps/a/src/main/kotlin/Config.kt: частичный синтаксический разбор',
    'apps/a/src/test/kotlin/ConfigTest.kt: partial syntax parse',
    'apps/a/src/main/kotlin/Config.kt: частичный синтаксический разбор',
    'Связь R1 с R2 не подтверждена.',
    'Связь R1 с R2 не подтверждена.',
  ];
  it('keeps the analysis notes apart from parser notes, each file once', () => {
    expect(splitGaps(gaps)).toEqual({
      notes: ['Связь R1 с R2 не подтверждена.'],
      parsed: ['apps/a/src/main/kotlin/Config.kt', 'apps/a/src/test/kotlin/ConfigTest.kt'],
    });
  });
  it('sums the parser notes up in one line with the files under it', () => {
    const html = renderToStaticMarkup(React.createElement(Gaps, { gaps }));
    expect(html).toContain('<span>2</span>');
    expect(html).toContain('прочитал не полностью 2 файла (из них тестов: 1)');
    expect(html).toContain('<code>Config.kt</code>');
    expect(html).toContain('<code>ConfigTest.kt</code><small> · тест</small>');
  });
});
