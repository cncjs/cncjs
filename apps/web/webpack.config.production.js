const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const ESLintPlugin = require('eslint-webpack-plugin');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const webpack = require('webpack');
const babelConfig = require('../../babel.config');
const buildConfig = require('../../build.config');
const rootPkg = require('../../package.json');
const CopyWebpackPlugin = require('copy-webpack-plugin');

dotenv.config({
  quiet: true,
  path: path.resolve(__dirname, 'webpack.config.production.env'),
});

// Use publicPath for production
const publicPath = ((payload) => {
  const algorithm = 'sha1';
  const buf = String(payload);
  const hash = crypto.createHash(algorithm).update(buf).digest('hex');
  return '/' + hash.substring(0, 8) + '/'; // 8 digits
})(process.env.CNCJS_BUILD_VERSION || rootPkg.version);
// CNCJS_BUILD_VERSION is set by scripts/build-latest.sh (version + commit id)
const buildVersion = process.env.CNCJS_BUILD_VERSION || rootPkg.version;

module.exports = {
  mode: 'production',
  cache: true,
  target: 'web',
  context: path.resolve(__dirname, 'src'),
  // webpack 5.94 + webpack-cli 5 shipped no source maps in dist; keep the package size the same
  devtool: false,
  entry: {
    main: [
      path.resolve(__dirname, 'src/index.jsx')
    ],
  },
  output: {
    path: path.resolve(__dirname, '../../dist/cncjs/app'),
    filename: '[name].[contenthash].bundle.js',
    publicPath: publicPath
  },
  module: {
    rules: [
      {
        test: /\.[jt]sx?$/,
        loader: 'babel-loader',
        options: {
          ...babelConfig(),
        },
        exclude: /node_modules/
      },
      {
        test: /\.styl$/,
        use: [
          MiniCssExtractPlugin.loader,
          {
            loader: 'css-loader',
            options: {
              modules: {
                // css-loader 7 defaults to named exports; the app uses `import styles from './x.styl'`
                namedExport: false,
                exportLocalsConvention: 'camelCase',
                localIdentName: '[path][name]__[local]--[hash:base64:5]',
              },
              importLoaders: 1,
            }
          },
          {
            loader: 'stylus-loader',
            options: {
              stylusOptions: {
                use: ['nib'],
                import: ['nib'],
              }
            }
          }
        ],
        exclude: [
          path.resolve(__dirname, 'src/styles'),
        ]
      },
      {
        test: /\.styl$/,
        use: [
          MiniCssExtractPlugin.loader,
          {
            loader: 'css-loader',
            options: {
              modules: false,
            }
          },
          'stylus-loader',
        ],
        include: [
          path.resolve(__dirname, 'src/styles'),
        ]
      },
      {
        test: /\.css$/,
        use: [
          'style-loader',
          'css-loader',
        ]
      },
      {
        test: /\.(png|jpg|svg)$/,
        type: 'asset',
        parser: {
          dataUrlCondition: { maxSize: 8192 },
        },
      },
      {
        test: /\.woff(2)?(\?v=[0-9]\.[0-9]\.[0-9])?$/,
        type: 'asset',
        parser: {
          dataUrlCondition: { maxSize: 10000 },
        },
      },
      {
        test: /\.(ttf|eot)(\?v=[0-9]\.[0-9]\.[0-9])?$/,
        type: 'asset/resource',
      },
    ].filter(Boolean)
  },
  optimization: {
    minimize: true,
  },
  plugins: [
    new webpack.DefinePlugin({
      'process.env': {
        NODE_ENV: JSON.stringify('production'),
        BUILD_VERSION: JSON.stringify(buildVersion),
        // changes with every build: busts the cached translation files (config/settings.js)
        BUILD_ID: JSON.stringify(`${buildVersion}-${Date.now().toString(36)}`),
        LANGUAGES: JSON.stringify(buildConfig.languages),
        TRACKING_ID: JSON.stringify(buildConfig.analytics.trackingId),
      }
    }),
    new ESLintPlugin({
      // The flat config lives in the repo root, not next to this webpack config.
      cwd: path.resolve(__dirname, '../..'),
      configType: 'flat',
      extensions: ['js', 'jsx', 'ts', 'tsx'],
      exclude: [
        '/node_modules/',
      ],
    }),
    new MiniCssExtractPlugin({
      filename: '[name].[contenthash].css',
      chunkFilename: '[id].css',
    }),
    new HtmlWebpackPlugin({
      filename: 'index.hbs',
      template: path.resolve(__dirname, 'index.hbs'),
    }),
    new CopyWebpackPlugin({
      patterns: [
        { from: 'sw.js', to: 'sw.js' },
        { from: 'manifest.webmanifest', to: 'manifest.webmanifest' },
        { from: 'offline.html', to: 'offline.html' },
      ],
    })
  ],
  resolve: {
    alias: {
      // `app/...` imports resolve to this package's src directory
      app: path.resolve(__dirname, 'src'),
      '@app': path.resolve(__dirname, 'src'),
      // compile the shared package from source (no build step needed for the web app)
      '@cncjs-next/shared': path.resolve(__dirname, '../../packages/shared/src'),
    },
    extensions: ['.js', '.jsx', '.ts', '.tsx'],
    fallback: {
      fs: false,
      net: false,
      path: require.resolve('path-browserify'),
      stream: require.resolve('stream-browserify'),
      // gcode-parser/gcode-interpreter import `timers`
      timers: require.resolve('timers-browserify'),
      tls: false,
    },
  },
};
