import { api, ApiError, setUnauthorizedHandler } from '../api';
import { API_URL } from '../config';
import { saveToken } from '../session';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});

const fetchMock = jest.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const respond = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

afterEach(() => {
  fetchMock.mockReset();
  setUnauthorizedHandler(null);
});

describe('api client', () => {
  it('identifies as the Android app and sends the stored token as a bearer header', async () => {
    await saveToken('token-123456789012345678901234');
    respond(200, []);
    await api.tasks();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/tasks`);
    expect(init.headers['X-Planary-Client']).toBe('android');
    expect(init.headers.Authorization).toBe('Bearer token-123456789012345678901234');
  });

  it('turns server errors into ApiError with the server message and signals 401 once signed in', async () => {
    const onUnauthorized = jest.fn();
    setUnauthorizedHandler(onUnauthorized);
    respond(401, { error: '로그인이 필요합니다.' });
    await expect(api.me()).rejects.toMatchObject({ status: 401, message: '로그인이 필요합니다.' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('reports a network failure as offline with a message the user can act on', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    const err = await api.tasks().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.offline).toBe(true);
    expect(err.message).toContain('인터넷');
  });

  it('sends JSON bodies and encodes ids in paths', async () => {
    respond(200, { id: 'a/b' });
    await api.toggleTask('a/b', '2026-12-20');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/tasks/a%2Fb/toggle`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ localDate: '2026-12-20' });
  });
});
