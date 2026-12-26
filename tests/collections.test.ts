import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const load = async (path: string) => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
type PostmanRequest = { method: string; url: string; body?: { raw: string } };
type Resource = { _type: string; method: string; url: string; body: { text?: string }; data: Record<string, string> };
const variables = (text = '') => text.replace(/\{\{ _\.(\w+) \}\}/g, '{{$1}}');

describe('API client collections', () => {
  it('keeps the Insomnia collection in sync with Postman', async () => {
    const postman = (await load('postman/HackMatch.postman_collection.json')).item.flatMap((folder: { item: { request: PostmanRequest }[] }) => folder.item.map(({ request }) => [request.method, request.url, request.body?.raw ?? '']));
    const insomnia = (await load('insomnia/HackMatch.insomnia.json')).resources.filter((r: Resource) => r._type === 'request').map((r: Resource) => [r.method, variables(r.url), variables(r.body.text)]);
    expect(insomnia).toHaveLength(33);
    expect(insomnia).toEqual(postman);
  });

  it('does not store a password or token', async () => {
    const environment = (await load('insomnia/HackMatch.insomnia.json')).resources.find((r: Resource) => r._type === 'environment');
    expect(environment.data).toMatchObject({ baseUrl: 'http://127.0.0.1:4000/api', password: '', token: '' });
  });
});
