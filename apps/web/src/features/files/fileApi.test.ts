// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBlob, readDocx } from '../../api/files';

vi.mock('../../api/client', () => ({
  baseUrl: () => 'https://fixture.test', getToken: () => 'fake-pairing', getSession: () => 'fake-session',
}));
afterEach(() => vi.unstubAllGlobals());

describe('project document fetches', () => {
  it('encodes the file path and sends pairing and device auth only in headers', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('test')).mockResolvedValueOnce(Response.json({ html: '<p>test</p>' }));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    expect((await readBlob('demo', 'a/b #&.png', signal)).size).toBe(4);
    expect(await readDocx('demo', 'tệp.docx', signal)).toBe('<p>test</p>');
    for (const [i, route] of ['raw', 'docx'].entries()) {
      const [url, options] = fetch.mock.calls[i];
      expect(new URL(url).pathname).toBe('/api/fs/' + route);
      expect([...new URL(url).searchParams.entries()]).toEqual([['project', 'demo'], ['path', i ? 'tệp.docx' : 'a/b #&.png']]);
      expect(options).toMatchObject({ signal, cache: 'no-store', headers: { Authorization: 'Bearer fake-pairing', 'X-RAC-Session': 'fake-session' } });
    }
  });

  it('reports the download limit without forwarding the server error body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('fixture', { status: 413 })));
    await expect(readBlob('demo', 'huge.pdf', new AbortController().signal)).rejects.toThrow('30 MB');
  });
});
