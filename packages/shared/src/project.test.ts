import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROJECT_REPOSITORY_ID, PROJECT_URL } from './project.js';

describe('where OpenADLC lives', () => {
  it('is the same in the code and in package.json', () => {
    const root = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
      repository: { url: string };
      homepage: string;
      bugs: { url: string };
    };
    expect(root.repository.url).toBe(`${PROJECT_URL}.git`);
    expect(root.homepage).toBe(`${PROJECT_URL}#readme`);
    expect(root.bugs.url).toBe(`${PROJECT_URL}/issues`);
  });

  it('is pinned to its repository id, which a namesake at a freed name cannot have', () => {
    // OpenADLC's id (620legal/OpenADLC's, and orzelig/OpenADLC's since the transfer), as GitHub answers it and a release certificate carries it.
    expect(PROJECT_REPOSITORY_ID).toBe('1408842359');
  });
});
