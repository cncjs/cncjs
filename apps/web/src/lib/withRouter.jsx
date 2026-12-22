import PropTypes from 'prop-types';
import React, { useMemo } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

/**
 * react-router 6 removed `withRouter`. This HOC gives class components the
 * v4-style `history` / `location` / `match` props they were written against.
 * `history` only supports push and replace (all this app uses), backed by `useNavigate`.
 */
const withRouter = (Component) => {
  const ComponentWithRouter = (props) => {
    const location = useLocation();
    const navigate = useNavigate();
    const params = useParams();
    const history = useMemo(() => ({
      push: (to, state) => navigate(to, { state }),
      replace: (to, state) => navigate(to, { replace: true, state }),
      goBack: () => navigate(-1),
      location
    }), [navigate, location]);
    const match = useMemo(() => ({ params, path: location.pathname, url: location.pathname }), [params, location.pathname]);

    return <Component {...props} history={history} location={location} match={match} />;
  };
  ComponentWithRouter.displayName = `withRouter(${Component.displayName || Component.name || 'Component'})`;
  return ComponentWithRouter;
};

// Same shape as the v4 `withRouter.propTypes`, so consumers can keep spreading it into their own propTypes.
withRouter.propTypes = {
  match: PropTypes.object.isRequired,
  location: PropTypes.object.isRequired,
  history: PropTypes.object.isRequired
};

export default withRouter;
