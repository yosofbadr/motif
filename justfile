set shell := ["bash", "-euo", "pipefail", "-c"]

# The website: `just site dev`, `just site check`.
mod site

# Lists the recipes.
default:
    @just --list

# Installs what a fresh clone needs. Needs Xcode and Node.
setup:
    npm ci
    npm ci --prefix raycast

# Builds the engine and the app, and opens the app.
dev: build app
    open app/build/Motif.app

# Every check CI runs.
check: engine raycast app-test app

# Types, tests and build for the engine.
engine:
    npm run typecheck
    npm test
    npm run build

# Types, tests and lint for the Raycast extension.
raycast:
    cd raycast && npm run typecheck && npm test && npm run lint

# Runs the Mac app tests.
app-test:
    npm run app:test

# Tests that download real libraries. Takes a few minutes.
network:
    npm run test:network

# Compiles the engine into dist/.
build:
    npm run build

# Builds Motif.app into app/build.
app:
    npm run app

# Installs the motif command and the app.
install: build
    npm link
    motif init
    npm run app:install

# Loads the extension into Raycast.
raycast-dev:
    cd raycast && npm run dev
