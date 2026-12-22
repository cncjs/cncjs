#!/bin/bash
set -e  # stop on the first failing step (a failed webpack build used to end with exit 0 and an empty dist/cncjs/app)
# Development build into output/cncjs (used by `yarn dev`: NODE_ENV=development ./bin/cncjs)

mkdir -p output
rm -rf output/*

# packages/shared: TypeScript -> CommonJS (used by the compiled server through `@cncjs-next/shared`)
rm -rf packages/shared/dist
cross-env NODE_ENV=production babel packages/shared/src --extensions ".ts" --ignore "packages/shared/src/**/__tests__" -d packages/shared/dist

# entry points: server-cli.js and main.js sit next to each other in the output
mkdir -p output/cncjs/
cross-env NODE_ENV=development babel apps/server/src/server-cli.js --out-file output/cncjs/server-cli.js
cross-env NODE_ENV=development babel apps/desktop/src/main.js --out-file output/cncjs/main.js
cross-env NODE_ENV=development babel apps/desktop/src/preload.js --out-file output/cncjs/preload.js
cross-env NODE_ENV=development babel "apps/desktop/src/electron-app" --out-dir output/cncjs/electron-app

babel --extensions ".js,.jsx,.ts,.tsx" --ignore "apps/server/src/server-cli.js" -d output/cncjs/server apps/server/src
i18next-scanner --config apps/server/i18next-scanner.config.js \"apps/server/src/**/*.{html,js,jsx}\" \"!apps/server/src/i18n/**\" \"!**/node_modules/**\"

cross-env NODE_ENV=development webpack-cli --config apps/web/webpack.config.development.js
i18next-scanner --config apps/web/i18next-scanner.config.js \"apps/web/src/**/*.{html,js,jsx,ts,tsx}\" \"!apps/web/src/i18n/**\" \"!**/node_modules/**\"

mkdir -p output/cncjs/app
mkdir -p output/cncjs/server

cp -af apps/web/src/{favicon.ico,i18n,images,assets} output/cncjs/app/
cp -af apps/server/src/{i18n,views} output/cncjs/server/

# runtime manifest (package.json) and the compiled shared package (shared/)
node scripts/assemble-dist.js output/cncjs
