import { describe, expect, it } from 'vitest';
import { decodeEntities, htmlToText } from '../src/collectors/text';

describe('collector text helpers', () => {
  it('decodes named and numeric entities, keeps unknown ones', () => {
    expect(decodeEntities('A &amp; B &lt;x&gt; &#39;q&#39; &#x2019; &foo;')).toBe(
      "A & B <x> 'q' ’ &foo;",
    );
  });

  it('turns an HTML fragment into collapsed plain text', () => {
    expect(
      htmlToText('<p>Hello<br/>world</p><script>x()</script><style>a{}</style>  &nbsp;end'),
    ).toBe('Hello world end');
  });
});
