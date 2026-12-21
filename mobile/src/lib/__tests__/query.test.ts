import { onlineManager } from '@tanstack/react-query';
import { ApiError } from '../api';
import { queryClient } from '../query';

jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn(() => jest.fn()) }));

afterEach(() => {
  onlineManager.setOnline(true);
  queryClient.clear();
});

describe('query client', () => {
  it('fails a change made offline right away instead of parking it until the connection returns', async () => {
    onlineManager.setOnline(false);
    const offline = new ApiError(0, '인터넷에 연결되어 있지 않아요. 연결되면 다시 시도해 주세요.', true);
    const mutation = queryClient.getMutationCache().build(queryClient, {
      mutationFn: () => Promise.reject(offline),
    });

    await expect(mutation.execute(undefined)).rejects.toBe(offline);
    expect(mutation.state.isPaused).toBe(false);
  });
});
