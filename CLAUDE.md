# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build   # Build Chrome and Firefox distributions into dist/
npm run pack    # Build + create .zip files ready for store submission
npm run clean   # Remove dist/ directory
```

No test runner, no linter, no bundler — pure vanilla JavaScript.

## Architecture

Manifest V3 browser extension (Chrome + Firefox) that scrapes real estate listings from German portals and imports them into the Luan Immo admin system via a REST API.

**Content scripts** (`content/`) are injected per-portal and scrape property data from the active tab. Each script handles exactly one portal:
- `is24.js` — ImmoScout24 (primary source: `window.IS24.expose` JS object, with JSON-LD, `data-qa` DOM selectors, and regex as fallbacks)
- `immowelt.js` — Immowelt
- `kleinanzeigen.js` — Kleinanzeigen

**Popup** (`popup/popup.js`) is the main UI driver. It uses an explicit state machine:
`Unsupported → Ready → Loading → Preview → Importing → Success | Error`

State is managed locally and drives which DOM sections are shown/hidden. The popup sends a `scrapeData` message to the active tab's content script, receives the scraped payload, renders an editable preview form, then POSTs to the Luan Immo API on submission.

**Options page** (`options/options.js`) handles only `apiUrl` + `apiToken`, persisted in `browser.storage.sync`.

## API Integration

The extension POSTs to `{apiUrl}/api/properties` with `Authorization: Bearer {apiToken}`. Fields: `status`, `type`, `source`, `source_url`, `street`, `zip`, `city`, `price`, `size_sqm`, `rooms`, `year_built`, `notes`.

## Build System

`scripts/build.js` is a zero-dependency Node.js script. It:
1. Copies source files into `dist/chrome/` and `dist/firefox/`
2. Generates PNG icons programmatically (16×16, 48×48, 128×128 in blue `rgb(37, 99, 235)`)
3. Deep-merges `manifest.firefox.json` over `manifest.json` for the Firefox build
4. Optionally creates `.zip` archives using the system `zip` command (`--pack` flag)

Requires Node ≥ 18.

## Browser Compatibility

Cross-browser API calls use the pattern `typeof browser !== 'undefined' ? browser : chrome`. Firefox-specific settings (gecko ID, `browser_specific_settings`, minimum version 109) live in `manifest.firefox.json` which is merged at build time.