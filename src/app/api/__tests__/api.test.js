/* eslint-env jest */
import api from '..';

const mockUrls = [];

jest.mock('../../store', () => ({ get: jest.fn() }));
jest.mock('superagent-use', () => () => {
  const request = {
    use: jest.fn(),
    send: () => request,
    query: () => request,
    end: (callback) => callback(null, {}),
  };
  ['get', 'post', 'put', 'delete'].forEach((method) => {
    request[method] = (url) => {
      mockUrls.push(url);
      return request;
    };
  });
  return request;
});

const listRequests = (node, path = 'api') => Object.entries(node).flatMap(([key, value]) => (
  typeof value === 'function' ? [[`${path}.${key}`, value]] : listRequests(value, `${path}.${key}`)
));

const requests = listRequests(api).filter(([name]) => name !== 'api.downloadGCode'); // submits a form instead

test.each(requests)('%s requests a URL relative to the page', async (name, request) => {
  mockUrls.length = 0;
  await request('id');

  expect(mockUrls).toHaveLength(1);
  expect(new URL(mockUrls[0], 'http://localhost/cnc/').pathname).toMatch(/^\/cnc\/api\//);
});
