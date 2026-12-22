/* eslint import/no-dynamic-require: 0 */
import chainedFunction from 'chained-function';
import GoogleAnalytics4 from 'react-ga4';
import pubsub from 'pubsub-js';
import qs from 'qs';
import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  HashRouter as Router,
  Route,
  Routes
} from 'react-router-dom';
import i18next from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import HttpBackend from 'i18next-http-backend';
import { TRACE, DEBUG, INFO, WARN, ERROR } from 'universal-logger';
import { Provider as GridSystemProvider } from 'app/components/GridSystem';
import api from 'app/api';
import settings from './config/settings';
import portal from './lib/portal';
import controller from './lib/controller';
import './lib/machine'; // binds the machine store to the controller before the socket connects
import i18n from './lib/i18n';
import log from './lib/log';
import series from './lib/promise-series';
import promisify from './lib/promisify';
import * as user from './lib/user';
import store from './store';
import defaultState from './store/defaultState';
import App from './containers/App';
import Login from './containers/Login';
import Anchor from './components/Anchor';
import { Button } from './components/Buttons';
import ModalTemplate from './components/ModalTemplate';
import Modal from './components/Modal';
import ProtectedRoute from './components/ProtectedRoute';
import Space from './components/Space';
import TabletRoute from './tablet/TabletRoute';
import { applyUiParam, stripUiParam } from './tablet/lib/uiMode';
import './styles/vendor.styl';
import './styles/theme.styl';
import './styles/app.styl';
import './styles/theme-overrides.styl';
import { applyColorModeFromState } from './lib/theme';

const renderPage = () => {
  const container = document.createElement('div');
  document.body.appendChild(container);

  const tree = (
    <GridSystemProvider
      breakpoints={[576, 768, 992, 1200]}
      containerWidths={[540, 720, 960, 1140]}
      columns={12}
      gutterWidth={0}
      layout="floats"
    >
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/tablet/*" element={<ProtectedRoute component={TabletRoute} />} />
          <Route path="*" element={<ProtectedRoute component={App} />} />
        </Routes>
      </Router>
    </GridSystemProvider>
  );

  // StrictMode double-invokes renders, effects and ref callbacks to surface unsafe side effects.
  // It is a development-only tool: production builds render the tree as is.
  createRoot(container).render(process.env.NODE_ENV === 'development'
    ? <React.StrictMode>{tree}</React.StrictMode>
    : tree);
};

series([
  () => {
    const obj = qs.parse(window.location.search.slice(1));
    const level = {
      trace: TRACE,
      debug: DEBUG,
      info: INFO,
      warn: WARN,
      error: ERROR
    }[obj.log_level || settings.log.level];
    log.setLevel(level);
  },
  () => {
    // `?ui=tablet|desktop` picks the UI for this device (stored in localStorage), then leaves the URL clean.
    applyUiParam(window.location.search);
    const search = stripUiParam(window.location.search);
    if (search !== window.location.search) {
      window.history.replaceState(null, '', window.location.pathname + search + window.location.hash);
    }
  },
  () => promisify(next => {
    i18next
      .use(HttpBackend)
      .use(LanguageDetector)
      .init(settings.i18next, (t) => {
        next();
      });
  })(),
  () => promisify(next => {
    const token = store.get('session.token');
    user.signin({ token: token })
      .then(async ({ authenticated, token }) => {
        if (authenticated) {
          try {
            const res = await api.getState();
            const { allowAnonymousUsageDataCollection } = res.body || {};
            applyColorModeFromState(res);
            if (allowAnonymousUsageDataCollection && !GoogleAnalytics4.isInitialized) {
              GoogleAnalytics4.initialize([
                {
                  trackingId: settings.analytics.trackingId,
                  gaOptions: {
                    cookieDomain: 'none'
                  }
                },
              ]);
            }
          } catch (error) {
            log.error('Error initializing Google Analytics:', error);
          }

          log.debug('Create and establish a WebSocket connection');

          const host = '';
          const options = {
            auth: { token }
          };
          controller.connect(host, options, () => {
            // @see "src/web/containers/Login/Login.jsx"
            next();
          });
          return;
        }
        next();
      });
  })(),
]).then(async () => {
  log.info(`${settings.productName} ${settings.version}`);

  // Cross-origin communication
  window.addEventListener('message', (event) => {
    // TODO: event.origin

    const { token = '', action } = { ...event.data };

    // Token authentication
    if (token !== store.get('session.token')) {
      log.warn(`Received a message with an unauthorized token (${token}).`);
      return;
    }

    const { type, payload } = { ...action };
    if (type === 'connect') {
      pubsub.publish('message:connect', payload);
    } else if (type === 'resize') {
      pubsub.publish('message:resize', payload);
    } else {
      log.warn(`No valid action type (${type}) specified in the message.`);
    }
  }, false);

  { // Prevent browser from loading a drag-and-dropped file
    // @see http://stackoverflow.com/questions/6756583/prevent-browser-from-loading-a-drag-and-dropped-file
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    }, false);

    window.addEventListener('drop', (e) => {
      e.preventDefault();
    }, false);
  }

  { // Register service worker so the app can be installed as a PWA
    // Register immediately: the bundle runs after the window load event has already fired,
    // so /window.addEventListener('load', () => {}) is not necessary here.
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Non-fatal: the app works normally without a service worker
          console.warn('non-fatal: failed loading PWA service worker.');
        });
    } else {
        console.warn('non-fatal: service worker not supported.');
    }
  }

  { // Hide loading
    const loading = document.getElementById('loading');
    loading && loading.remove();
  }

  { // Change backgrond color after loading complete
    const body = document.querySelector('body');
    body.style.backgroundColor = 'var(--color-sidebar-bg)'; // sidebar background color
  }

  if (settings.error.corruptedWorkspaceSettings) {
    const text = await store.getConfig(); // async
    const url = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    const filename = `${settings.name}-${settings.version}.json`;

    await portal(({ onClose }) => (
      <Modal
        onClose={onClose}
        disableOverlay={true}
        showCloseButton={false}
      >
        <Modal.Body>
          <ModalTemplate type="error">
            <h5>{i18n._('Corrupted workspace settings')}</h5>
            <p>{i18n._('The workspace settings have become corrupted or invalid. Click Restore Defaults to restore default settings and continue.')}</p>
            <div>
              <Anchor
                href={url}
                download={filename}
              >
                <i className="fa fa-download" />
                <Space width="4" />
                {i18n._('Download workspace settings')}
              </Anchor>
            </div>
          </ModalTemplate>
        </Modal.Body>
        <Modal.Footer>
          <Button
            btnStyle="danger"
            onClick={chainedFunction(
              async () => {
                // Reset to default state
                store.state = defaultState;

                // Persist data locally
                await store.persist(); // async
              },
              onClose
            )}
          >
            {i18n._('Restore Defaults')}
          </Button>
        </Modal.Footer>
      </Modal>
    ));
  }

  renderPage();
}).catch(err => {
  log.error(err);
});
