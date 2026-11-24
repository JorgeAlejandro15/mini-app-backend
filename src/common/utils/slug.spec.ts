import { generateSlug } from './slug';

describe('generateSlug', () => {
  it('genera un slug de 22 caracteres url-safe', () => {
    const slug = generateSlug();

    expect(slug).toHaveLength(22);
    expect(slug).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('genera slugs distintos en llamadas consecutivas', () => {
    expect(generateSlug()).not.toBe(generateSlug());
  });
});
