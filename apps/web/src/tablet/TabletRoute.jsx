import withRouter from 'app/lib/withRouter';
import TabletApp from './index';

// Router glue: ProtectedRoute renders this without route props, withRouter injects history/location.
export default withRouter(TabletApp);
