import PropTypes from 'prop-types';
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import * as user from 'app/lib/user';
import log from 'app/lib/log';

// Route element wrapper: renders `component` when signed in, otherwise redirects to /login
// (remembering where the user came from in the location state).
const ProtectedRoute = ({ component: Component, ...rest }) => {
  const location = useLocation();

  if (user.isAuthenticated()) {
    return Component ? <Component {...rest} /> : null;
  }

  const redirectFrom = location.pathname;
  const redirectTo = '/login';
  if (redirectFrom === redirectTo) {
    return null;
  }

  log.debug(`Redirect from "${redirectFrom}" to "${redirectTo}"`);

  return (
    <Navigate
      replace
      to={redirectTo}
      state={{ from: location }}
    />
  );
};

ProtectedRoute.propTypes = {
  component: PropTypes.elementType
};

export default ProtectedRoute;
