# Development build into output/cncjs (used by `yarn win-dev`); keep in sync with build-dev.sh

# Prepare output directory
if (Test-Path -Path "output") {
    Remove-Item -Recurse -Force "output"
}
New-Item -ItemType Directory -Path "output"

# packages/shared: TypeScript -> CommonJS (used by the compiled server through `@cncjs-next/shared`)
if (Test-Path -Path "packages/shared/dist") {
    Remove-Item -Recurse -Force "packages/shared/dist"
}
cross-env NODE_ENV=production babel "packages/shared/src" --extensions ".ts" --ignore "packages/shared/src/**/__tests__" -d "packages/shared/dist"

# Entry points: server-cli.js and main.js sit next to each other in the output
New-Item -ItemType Directory -Force -Path "output/cncjs"
cross-env NODE_ENV=development babel "apps/server/src/server-cli.js" --out-file "output/cncjs/server-cli.js"
cross-env NODE_ENV=development babel "apps/desktop/src/main.js" --out-file "output/cncjs/main.js"
cross-env NODE_ENV=development babel "apps/desktop/src/preload.js" --out-file "output/cncjs/preload.js"
cross-env NODE_ENV=development babel "apps/desktop/src/electron-app" --out-dir "output/cncjs/electron-app"

# Compile server code with Babel
babel --extensions ".js,.jsx,.ts,.tsx" --ignore "apps/server/src/server-cli.js" -d "output/cncjs/server" "apps/server/src"

# Scan i18n translations
i18next-scanner --config "apps/server/i18next-scanner.config.js" `
    "apps/server/src/**/*.{html,js,jsx}" "!apps/server/src/i18n/**" "!**/node_modules/**"

cross-env NODE_ENV=development webpack-cli --config "apps/web/webpack.config.development.js"

i18next-scanner --config "apps/web/i18next-scanner.config.js" `
    "apps/web/src/**/*.{html,js,jsx,ts,tsx}" "!apps/web/src/i18n/**" "!**/node_modules/**"

# Copy necessary files
New-Item -ItemType Directory -Force -Path "output/cncjs/app"
New-Item -ItemType Directory -Force -Path "output/cncjs/server"
Copy-Item -Path "apps/web/src/favicon.ico" -Destination "output/cncjs/app"
Copy-Item -Path "apps/web/src/i18n" -Destination "output/cncjs/app" -Recurse
Copy-Item -Path "apps/web/src/images" -Destination "output/cncjs/app" -Recurse
Copy-Item -Path "apps/web/src/assets" -Destination "output/cncjs/app" -Recurse
Copy-Item -Path "apps/server/src/i18n" -Destination "output/cncjs/server" -Recurse
Copy-Item -Path "apps/server/src/views" -Destination "output/cncjs/server" -Recurse

# Runtime manifest (package.json) and the compiled shared package (shared/)
node scripts/assemble-dist.js output/cncjs

Write-Host "Build complete." -ForegroundColor Green
