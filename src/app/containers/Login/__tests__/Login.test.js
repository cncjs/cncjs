/* eslint-env jest */
import controller from 'app/lib/controller';
import Login from '../Login';

jest.mock('react-router-dom', () => ({ withRouter: (Component) => Component }));
jest.mock('react-ga4', () => ({}));
jest.mock('app/api', () => ({ getState: () => Promise.resolve({ body: {} }) }));
jest.mock('app/components/Anchor', () => 'a');
jest.mock('app/components/Notifications', () => ({ Notification: 'div' }));
jest.mock('app/components/Space', () => 'span');
jest.mock('app/config/settings', () => ({}));
jest.mock('app/lib/controller', () => ({ connect: jest.fn() }));
jest.mock('app/lib/i18n', () => ({ _: (text) => text }));
jest.mock('app/lib/log', () => ({ debug: jest.fn(), error: jest.fn() }));
jest.mock('app/lib/theme', () => ({ applyColorModeFromState: jest.fn() }));
jest.mock('app/lib/user', () => ({ signin: () => Promise.resolve({ authenticated: true }) }));
jest.mock('app/store', () => ({ get: () => 'token' }));
jest.mock('../index.styl', () => ({}));

afterEach(() => {
  delete global.document;
});

test.each([
  ['http://localhost:8000/', '/socket.io'],
  ['http://localhost:8000/cnc/?lang=de#/login', '/cnc/socket.io'],
])('connects to Socket.IO under the base path of %s', async (baseURI, path) => {
  global.document = { baseURI };
  const login = new Login({});
  login.setState = jest.fn();
  login.fields = { name: { value: 'user' }, password: { value: 'password' } };

  const connected = new Promise(resolve => {
    controller.connect.mockImplementation((host, options) => resolve(options));
  });
  login.actions.handleSignIn({ preventDefault: jest.fn() });

  expect(await connected).toMatchObject({ path, query: 'token=token' });
});
