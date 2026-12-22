import React, { PureComponent } from 'react';
import { Navigate } from 'react-router-dom';
import withRouter from 'app/lib/withRouter';
import { trackPage } from '../lib/analytics';
import { getTabletRedirect, readUiMode } from '../tablet/lib/uiMode';
import TabletSuggestion from '../tablet/TabletSuggestion';
import Header from './Header';
import Sidebar from './Sidebar';
import Workspace from './Workspace';
import Settings from './Settings';
import styles from './App.styl';

class App extends PureComponent {
    render() {
      const { location } = this.props;

      // This device prefers the tablet UI (`?ui=tablet`): send the desktop entry routes there.
      const tabletRedirect = getTabletRedirect(location.pathname, readUiMode());
      if (tabletRedirect) {
        return <Navigate replace to={tabletRedirect} />;
      }

      const accepted = ([
        '/workspace',
        '/settings',
        '/settings/general',
        '/settings/workspace',
        '/settings/machine-profiles',
        '/settings/user-accounts',
        '/settings/controller',
        '/settings/commands',
        '/settings/events',
        '/settings/keypad',
        '/settings/about'
      ].indexOf(location.pathname) >= 0);

      if (!accepted) {
        return (
          <Navigate
            replace
            to="/workspace"
            state={{ from: location }}
          />
        );
      }

      trackPage(location.pathname);

      return (
        <div>
          <TabletSuggestion history={this.props.history} />
          <Header {...this.props} />
          <aside className={styles.sidebar} id="sidebar">
            <Sidebar {...this.props} />
          </aside>
          <div role="main" className={styles.main}>
            <div className={styles.content}>
              <Workspace
                {...this.props}
                style={{
                  display: (location.pathname !== '/workspace') ? 'none' : 'block'
                }}
              />
              {location.pathname.indexOf('/settings') === 0 &&
                <Settings {...this.props} />}
            </div>
          </div>
        </div>
      );
    }
}

export default withRouter(App);
