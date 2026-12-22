/* eslint callback-return: 0 */
import fs from 'fs';
import path from 'path';
import compress from 'compression';
import cookieParser from 'cookie-parser';
import engines from 'consolidate';
import errorhandler from 'errorhandler';
import express from 'express';
import { expressjwt } from 'express-jwt';
import session from 'express-session';
import 'hogan.js'; // required by consolidate
import i18next from 'i18next';
import i18nextBackend from 'i18next-fs-backend';
import jwt from 'jsonwebtoken';
import methodOverride from 'method-override';
import morgan from 'morgan';
import favicon from 'serve-favicon';
import serveStatic from 'serve-static';
import { staticCacheHeaders } from './lib/static-cache-control';
import sessionFileStore from 'session-file-store';
import _get from 'lodash/get';
import _noop from 'lodash/noop';
import {
  LanguageDetector as i18nextLanguageDetector,
  handle as i18nextHandle
} from 'i18next-http-middleware';
import urljoin from './lib/urljoin';
import logger from './lib/logger';
import settings from './config/settings';
import { publicRoutes, protectedRoutes } from './api/routes';
import { createCorsMiddleware, getAllowedOrigins } from './lib/allowed-origins';
import { apiErrorHandler, sendError } from './api/errors';
import errclient from './lib/middleware/errclient';
import errlog from './lib/middleware/errlog';
import errnotfound from './lib/middleware/errnotfound';
import errserver from './lib/middleware/errserver';
import config from './services/configstore';
import {
  ipAccessControl,
  validateUser
} from './access-control';
import {
  ERR_FORBIDDEN
} from './constants';

const log = logger('app');

const renderPage = (view = 'index', cb = _noop) => (req, res, next) => {
  // Override IE's Compatibility View Settings
  // http://stackoverflow.com/questions/6156639/x-ua-compatible-is-set-to-ie-edge-but-it-still-doesnt-stop-compatibility-mode
  res.set({ 'X-UA-Compatible': 'IE=edge' });

  const locals = { ...cb(req, res) };
  res.render(view, locals);
};

const appMain = () => {
  const app = express();

  { // Settings
    if (process.env.NODE_ENV === 'development') {
      // Error handler - https://github.com/expressjs/errorhandler
      // Development error handler, providing stack traces and error message responses
      // for requests accepting text, html, or json.
      app.use(errorhandler());

      // a custom "verbose errors" setting which can be used in the templates via settings['verbose errors']
      app.enable('verbose errors'); // Enables verbose errors in development
      app.disable('view cache'); // Disables view template compilation caching in development
    } else {
      // a custom "verbose errors" setting which can be used in the templates via settings['verbose errors']
      app.disable('verbose errors'); // Disables verbose errors in production
      app.enable('view cache'); // Enables view template compilation caching in production
    }

    app.enable('trust proxy'); // Enables reverse proxy support, disabled by default
    app.enable('case sensitive routing'); // Enable case sensitivity, disabled by default, treating "/Foo" and "/foo" as the same
    app.disable('strict routing'); // Enable strict routing, by default "/foo" and "/foo/" are treated the same by the router
    app.disable('x-powered-by'); // Enables the X-Powered-By: Express HTTP header, enabled by default

    for (let i = 0; i < settings.view.engines.length; ++i) {
      const extension = settings.view.engines[i].extension;
      const template = settings.view.engines[i].template;
      app.engine(extension, engines[template]);
    }
    app.set('view engine', settings.view.defaultExtension); // The default engine extension to use when omitted
    app.set('views', [
      path.resolve(__dirname, '../app'),
      path.resolve(__dirname, 'views')
    ]); // The view directory path

    log.debug('app.settings: %j', app.settings);
  }

  // Setup i18n (i18next)
  i18next
    .use(i18nextBackend)
    .use(i18nextLanguageDetector)
    .init(settings.i18next);

  // IP Address Access Control
  app.use(ipAccessControl());

  // Opt-in CORS for the REST API (`allowedOrigins` in the config file); same-origin only by default
  app.use(urljoin(settings.route, 'api'), createCorsMiddleware(getAllowedOrigins().origins));

  // Removes the 'X-Powered-By' header in earlier versions of Express
  app.use((req, res, next) => {
    res.removeHeader('X-Powered-By');
    next();
  });

  // Middleware
  // https://github.com/senchalabs/connect

  try {
    // https://github.com/valery-barysok/session-file-store
    const path = settings.middleware.session.path; // Defaults to './cncjs-sessions'

    fs.rmSync(path, { recursive: true, force: true });
    fs.mkdirSync(path, { recursive: true });

    const FileStore = sessionFileStore(session);
    app.use(session({
      // https://github.com/expressjs/session#secret
      secret: settings.secret,

      // https://github.com/expressjs/session#resave
      resave: true,

      // https://github.com/expressjs/session#saveuninitialized
      saveUninitialized: true,

      store: new FileStore({
        path: path,
        logFn: (...args) => {
          log.debug.apply(log, args);
        }
      })
    }));
  } catch (err) {
    log.error(err);
  }

  app.use(favicon(path.join(_get(settings, 'assets.app.path', ''), 'favicon.ico')));
  app.use(cookieParser());

  // Express' built-in body parsing (body-parser). This only handles urlencoded and json bodies.
  // https://expressjs.com/en/api.html#express.json
  // Note. Since Express 5 `req.body` stays undefined when no parser matched the request.
  app.use(express.json(settings.middleware['body-parser'].json));
  app.use(express.urlencoded(settings.middleware['body-parser'].urlencoded));
  app.use((req, res, next) => {
    if (req.body === undefined) {
      req.body = {};
    }
    next();
  });

  // https://github.com/expressjs/method-override
  app.use(methodOverride());
  if (settings.verbosity > 0) {
    // https://github.com/expressjs/morgan#use-custom-token-formats
    // Add an ID to all requests and displays it using the :id token
    morgan.token('id', (req, res) => {
      return req.session.id;
    });
    app.use(morgan(settings.middleware.morgan.format));
  }
  app.use(compress(settings.middleware.compression));

  Object.keys(settings.assets).forEach((name) => {
    const asset = settings.assets[name];

    log.debug('assets: name=%s, asset=%s', name, JSON.stringify(asset));
    if (!(asset.path)) {
      log.error('asset path is not defined');
      return;
    }

    asset.routes.forEach((assetRoute) => {
      const route = urljoin(settings.route || '/', assetRoute || '');
      log.debug('> route=%s', name, route);
      app.use(route, serveStatic(asset.path, {
        maxAge: asset.maxAge,
        // hashed bundle assets stay cacheable for a year; translations, manifest, service worker etc. are revalidated
        setHeaders: staticCacheHeaders(asset.maxAge)
      }));
    });
  });

  app.use(i18nextHandle(i18next, {}));

  { // Secure API Access
    app.use(urljoin(settings.route, 'api'), expressjwt({
      secret: config.get('secret'),
      algorithms: ['HS256'], // tokens are signed by jsonwebtoken with its default algorithm
      credentialsRequired: true
    }));

    app.use(async (err, req, res, next) => {
      // A malformed or oversized request body (body-parser) is answered by `apiErrorHandler`; it must not vanish here
      if (err && err.name !== 'UnauthorizedError' && typeof err.type === 'string' && err.status >= 400 && err.status < 500) {
        next(err);
        return;
      }

      let bypass = !(err && (err.name === 'UnauthorizedError'));

      // Check whether the app is running in development mode
      bypass = bypass || (process.env.NODE_ENV === 'development');

      // Check whether the request path is not restricted
      const whitelist = [
        // Also see "src/app/api/index.js"
        urljoin(settings.route, 'api/signin')
      ];
      bypass = bypass || whitelist.some(path => {
        return req.path.indexOf(path) === 0;
      });

      if (!bypass) {
        // Check whether the provided credential is correct
        const token = _get(req, 'query.token') || _get(req, 'body.token');
        try {
          // User Validation
          const user = jwt.verify(token, settings.secret) || {};
          await validateUser(user);
          bypass = true;
        } catch (err) {
          log.warn(err);
        }
      }

      if (!bypass) {
        const ipaddr = req.ip || req.connection.remoteAddress;
        log.warn(`Forbidden: ipaddr=${ipaddr}, code="${err.code}", message="${err.message}"`);
        res.status(ERR_FORBIDDEN).end('Forbidden Access');
        return;
      }

      next();
    });
  }

  { // Register API routes with public access
    // Also see "src/app/app.js"
    publicRoutes.forEach(([method, path, handler]) => app[method](urljoin(settings.route, path), handler));
  }

  { // Register API routes with authorized access
    protectedRoutes.forEach(([method, path, handler]) => app[method](urljoin(settings.route, path), handler));
  }

  { // API errors: unknown routes and body-parser failures answer `{ code, message }` as JSON, never HTML
    app.use(urljoin(settings.route, 'api'), (req, res) => {
      sendError(res, 404, 'ENOENT', 'Not found');
    });
    app.use(urljoin(settings.route, 'api'), apiErrorHandler);
  }

  // page
  app.get(urljoin(settings.route, '/'), renderPage('index.hbs', (req, res) => {
    const webroot = _get(settings, 'assets.app.routes[0]', ''); // with trailing slash
    const lng = req.language;
    const t = req.t;
    const clientConfig = {
      connectionRecovery: {
        offlineFallback: config.get('connectionRecovery.offlineFallback') === true
      }
    };
    // Keep the JSON inside its script data block.
    const clientConfigJson = JSON.stringify(clientConfig).replace(/</g, '\\u003c');

    return {
      webroot: webroot,
      lang: lng,
      colorMode: config.get('state.colorMode') === 'dark' ? 'dark' : 'light',
      clientConfigJson: clientConfigJson,
      title: `${t('title')} ${settings.version}`,
      loading: t('loading')
    };
  }));

  { // Error handling
    app.use(errlog());
    app.use(errclient({
      error: 'XHR error'
    }));
    app.use(errnotfound({
      view: path.join('common', '404.hogan'),
      error: 'Not found'
    }));
    app.use(errserver({
      view: path.join('common', '500.hogan'),
      error: 'Internal server error'
    }));
  }

  return app;
};

export default appMain;
