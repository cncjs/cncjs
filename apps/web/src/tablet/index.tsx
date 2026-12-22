import React from 'react';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import machine from 'app/lib/machine';
import * as user from 'app/lib/user';
import settings from 'app/config/settings';
import store from 'app/store';
import {
  ColorModeController,
  type ColorPref,
  changeColorPref,
  readColorPref,
  subscribeColorPref,
} from './lib/colorPref';
import { setActivity } from './lib/keepAwake';
import { enforceLanguagePref } from './lib/language';
import { tabletPrefs } from './lib/prefs';
import { ThemeColorController } from './lib/themeColor';
import { TabletConnection } from './lib/connection';
import { switchUiMode } from './lib/uiMode';
import type { Orientation } from './screens/types';
import TabletShell from './shell/TabletShell';
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles/tokens.styl';

interface TabletAppProps {
  history: {
    push(path: string): void;
    replace(path: string): void;
  };
  location: { pathname: string };
}

interface TabletAppState {
  colorPref: ColorPref;
  orientation: Orientation;
}

const currentOrientation = (): Orientation => (
  window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait'
);

/**
 * Top-level component of `#/tablet`. Rendered by its own route, outside the desktop App chrome
 * (Header, Sidebar). Owns the things that outlive a screen: the connection helper (on the shared
 * socket controller), the per-device color override, orientation.
 */
class TabletApp extends React.Component<TabletAppProps, TabletAppState> {
  state: TabletAppState = {
    colorPref: readColorPref(),
    orientation: currentOrientation(),
  };

  private connection = new TabletConnection(controller, machine);

  private colorMode = new ColorModeController(document.documentElement);

  private themeColor = new ThemeColorController(document);

  private unsubscribers: Array<() => void> = [];

  componentDidMount() {
    document.documentElement.setAttribute('data-ui', 'tablet');
    this.applyColorPref(this.state.colorPref);
    // The color mode can be changed from the menu and from the Settings screen.
    this.unsubscribers = [
      subscribeColorPref((colorPref) => {
        this.applyColorPref(colorPref);
        this.setState({ colorPref });
      }),
      tabletPrefs.subscribe((prefs) => setActivity('ui', prefs.keepAwake)),
    ];
    setActivity('ui', tabletPrefs.get().keepAwake);
    // A stored language choice wins over a detector result that disagrees (cleared cache); reloads in that case.
    enforceLanguagePref(tabletPrefs.get().language);
    window.addEventListener('resize', this.handleResize);
    this.connection.start();
  }

  componentWillUnmount() {
    window.removeEventListener('resize', this.handleResize);
    this.connection.stop();
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    setActivity('ui', false);
    this.colorMode.restore();
    this.themeColor.restore();
    document.documentElement.removeAttribute('data-ui');
  }

  private applyColorPref(colorPref: ColorPref) {
    this.colorMode.apply(colorPref);
    this.themeColor.apply(this.colorMode.current());
  }

  private handleResize = () => {
    const orientation = currentOrientation();
    if (orientation !== this.state.orientation) {
      this.setState({ orientation });
    }
  };

  private handleColorPref = (colorPref: ColorPref) => {
    changeColorPref(colorPref);
  };

  private handleDesktop = () => {
    switchUiMode('desktop', this.props.history);
  };

  private handleSignOut = () => {
    controller.disconnect();
    user.signout();
    // Re-render the route so ProtectedRoute sends the person to the login page.
    this.props.history.replace(this.props.location.pathname);
  };

  render() {
    return (
      <div data-tablet-root="" data-testid="tablet-root">
        <TabletShell
          connection={this.connection}
          orientation={this.state.orientation}
          colorPref={this.state.colorPref}
          onColorPref={this.handleColorPref}
          onDesktop={this.handleDesktop}
          onSignOut={store.get('session.enabled') ? this.handleSignOut : undefined}
          version={`${settings.productName} ${settings.version} · ${i18n._('Tablet UI')}`}
        />
        <div data-tablet-portal="" />
      </div>
    );
  }
}

export default TabletApp;
