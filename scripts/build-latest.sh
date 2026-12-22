#!/bin/bash
set -e  # stop on the first failing step (a failed webpack build used to end with exit 0 and an empty dist/cncjs/app)
# Like build-prod.sh, but the version is suffixed with the commit id (CI branch builds)
PACKAGE_VERSION=${npm_package_version:-0.0.0}
COMMIT_ID_SHORT=`git rev-parse --short HEAD`
export CNCJS_BUILD_VERSION=${PACKAGE_VERSION}-${COMMIT_ID_SHORT:-latest}

mkdir -p dist
rm -rf dist/*

# packages/shared: TypeScript -> CommonJS (used by the compiled server through `@cncjs-next/shared`)
rm -rf packages/shared/dist
cross-env NODE_ENV=production babel packages/shared/src --extensions ".ts" --ignore "packages/shared/src/**/__tests__" -d packages/shared/dist

# entry points: server-cli.js and main.js sit next to each other in the output
mkdir -p dist/cncjs/
cross-env NODE_ENV=production babel apps/server/src/server-cli.js --out-file dist/cncjs/server-cli.js
cross-env NODE_ENV=production babel apps/desktop/src/main.js --out-file dist/cncjs/main.js
cross-env NODE_ENV=production babel apps/desktop/src/preload.js --out-file dist/cncjs/preload.js
cross-env NODE_ENV=production babel "apps/desktop/src/electron-app" --out-dir dist/cncjs/electron-app

babel --extensions ".js,.jsx,.ts,.tsx" --ignore "apps/server/src/server-cli.js" -d dist/cncjs/server apps/server/src
i18next-scanner --config apps/server/i18next-scanner.config.js \"apps/server/src/**/*.{html,js,jsx}\" \"!apps/server/src/i18n/**\" \"!**/node_modules/**\"

cross-env NODE_ENV=production webpack-cli --config apps/web/webpack.config.production.js
i18next-scanner --config apps/web/i18next-scanner.config.js \"apps/web/src/**/*.{html,js,jsx,ts,tsx}\" \"!apps/web/src/i18n/**\" \"!**/node_modules/**\"

mkdir -p dist/cncjs/app
mkdir -p dist/cncjs/server

cp -af apps/web/src/{favicon.ico,i18n,images,assets} dist/cncjs/app/
cp -af apps/server/src/{i18n,views} dist/cncjs/server/

# runtime manifest (package.json) and the compiled shared package (shared/)
node scripts/assemble-dist.js dist/cncjs
