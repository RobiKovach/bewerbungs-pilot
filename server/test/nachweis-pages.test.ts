import { describe, expect, it } from 'vitest';
import { squeezeEmptyParagraphs } from '../src/nachweis/forms/pages.js';

describe('squeezeEmptyParagraphs', () => {
  it('squeezes empty paragraphs, keeps text and pictures as they are', () => {
    const text = '<w:p><w:r><w:t>Unterschrift</w:t></w:r></w:p>';
    const picture = '<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p>';
    const oldPicture = '<w:p><w:r><w:pict><v:shape/></w:pict></w:r></w:p>';
    const out = squeezeEmptyParagraphs(`<w:p/><w:p w:rsidR="1"></w:p>${text}${picture}${oldPicture}`);
    expect(out).toContain(text);
    expect(out).toContain(picture);
    expect(out).toContain(oldPicture);
    expect(out.match(/<w:spacing /g)).toHaveLength(2);
  });
});
