/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import withRouter from '../withRouter';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('withRouter', () => {
  it('injects v4-style history, location and match props into a class component', () => {
    let received;
    class Probe extends React.Component {
      render() {
        received = this.props;
        return null;
      }
    }
    const Wrapped = withRouter(Probe);
    act(() => {
      TestRenderer.create(
        <MemoryRouter initialEntries={['/settings/general']}>
          <Routes>
            <Route path="*" element={<Wrapped id="x" />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(received.id).toBe('x');
    expect(received.location.pathname).toBe('/settings/general');
    expect(typeof received.history.push).toBe('function');
    expect(typeof received.history.replace).toBe('function');

    act(() => {
      received.history.push('/settings/about');
    });
    expect(received.location.pathname).toBe('/settings/about');
    act(() => {
      received.history.replace('/workspace');
    });
    expect(received.location.pathname).toBe('/workspace');
  });
});
