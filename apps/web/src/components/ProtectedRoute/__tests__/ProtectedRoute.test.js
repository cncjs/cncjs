/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import * as user from 'app/lib/user';
import ProtectedRoute from '../index';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('app/lib/user', () => ({ isAuthenticated: jest.fn() }));
jest.mock('app/lib/log', () => ({ debug: jest.fn() }));

const Page = () => <span>page</span>;

const render = (authenticated, path = '/workspace') => {
  user.isAuthenticated.mockReturnValue(authenticated);
  let location;
  const Login = () => {
    location = useLocation();
    return <span>login</span>;
  };
  let renderer;
  act(() => {
    renderer = TestRenderer.create(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<ProtectedRoute component={Page} />} />
        </Routes>
      </MemoryRouter>
    );
  });
  return { json: JSON.stringify(renderer.toJSON()), getLocation: () => location };
};

describe('ProtectedRoute', () => {
  it('renders the component when signed in', () => {
    expect(render(true).json).toContain('page');
  });

  it('redirects to /login and remembers where the user came from', () => {
    const { json, getLocation } = render(false, '/settings/about');
    expect(json).toContain('login');
    expect(getLocation().pathname).toBe('/login');
    expect(getLocation().state.from.pathname).toBe('/settings/about');
  });
});
