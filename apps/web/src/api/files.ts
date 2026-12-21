import { baseUrl, getSession, getToken } from './client';

export const tooLarge = 'Tệp vượt quá giới hạn 30 MB.';

async function read(route: 'raw' | 'docx', project: string, path: string, signal: AbortSignal) {
  const session = getSession();
  const response = await fetch(baseUrl() + '/api/fs/' + route + '?' + new URLSearchParams({ project, path }), {
    headers: { Authorization: 'Bearer ' + getToken(), ...(session ? { 'X-RAC-Session': session } : {}) },
    signal, cache: 'no-store',
  });
  if (response.status === 413) throw new Error(tooLarge);
  if (!response.ok) throw new Error('Không đọc được tệp.');
  return response;
}

export async function readBlob(project: string, path: string, signal: AbortSignal) {
  return (await read('raw', project, path, signal)).blob();
}

export async function readDocx(project: string, path: string, signal: AbortSignal): Promise<string> {
  const result = await (await read('docx', project, path, signal)).json();
  if (typeof result?.html !== 'string') throw new Error('Không đọc được tài liệu.');
  return result.html;
}
