const api = typeof browser !== 'undefined' ? browser : chrome;

// ── Supported portals ──────────────────────────────────────────────────────
const PORTALS = {
    'immoscout24': {
        pattern: /^https:\/\/www\.immobilienscout24\.de\/expose\//,
        label: 'ImmoScout24',
        className: 'is24',
    },
    'immowelt': {
        pattern: /^https:\/\/www\.immowelt\.de\/expose\//,
        label: 'Immowelt',
        className: 'immowelt',
    },
    'kleinanzeigen': {
        pattern: /^https:\/\/www\.kleinanzeigen\.de\/s-anzeige\//,
        label: 'Kleinanzeigen',
        className: 'kleinanzeigen',
    },
};

// ── State management ───────────────────────────────────────────────────────
const states = ['Unsupported', 'Ready', 'Loading', 'Preview', 'Importing', 'Success', 'Error'];

function showState(name) {
    states.forEach(s => {
        const el = document.getElementById('state' + s);
        el.classList.toggle('active', s === name);
    });
}

// ── DOM refs ───────────────────────────────────────────────────────────────
const portalBar    = document.getElementById('portalBar');
const portalBadge  = document.getElementById('portalBadge');
const portalUrl    = document.getElementById('portalUrl');
const configWarn   = document.getElementById('configWarning');

const fieldType    = document.getElementById('fieldType');
const fieldStatus  = document.getElementById('fieldStatus');
const fieldStreet  = document.getElementById('fieldStreet');
const fieldZip     = document.getElementById('fieldZip');
const fieldCity    = document.getElementById('fieldCity');
const fieldPrice   = document.getElementById('fieldPrice');
const fieldSize    = document.getElementById('fieldSize');
const fieldRooms   = document.getElementById('fieldRooms');
const fieldYear    = document.getElementById('fieldYear');

const linkProperty = document.getElementById('linkProperty');
const errorMessage = document.getElementById('errorMessage');

// ── Current tab state ──────────────────────────────────────────────────────
let currentTab    = null;
let currentPortal = null;
let scrapedData   = null;

// ── Init ───────────────────────────────────────────────────────────────────
async function init() {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    currentPortal = null;
    for (const [key, portal] of Object.entries(PORTALS)) {
        if (portal.pattern.test(tab.url || '')) {
            currentPortal = { key, ...portal };
            break;
        }
    }

    if (!currentPortal) {
        showState('Unsupported');
        return;
    }

    // Show portal bar
    portalBar.style.display = 'flex';
    portalBadge.textContent = currentPortal.label;
    portalBadge.className   = 'portal-badge ' + currentPortal.className;
    portalUrl.textContent   = tab.url;

    // Check config
    const { apiUrl, apiToken } = await api.storage.sync.get(['apiUrl', 'apiToken']);
    if (!apiUrl || !apiToken) {
        configWarn.classList.add('visible');
    }

    showState('Ready');
}

// ── Scrape ─────────────────────────────────────────────────────────────────
async function scrape() {
    showState('Loading');

    try {
        const response = await api.tabs.sendMessage(currentTab.id, { action: 'scrape' });

        if (!response || !response.ok) {
            throw new Error(response?.error || 'Keine Antwort vom Content-Script. Lade die Seite neu und versuche es erneut.');
        }

        scrapedData = response.data;
        populatePreview(scrapedData);
        showState('Preview');
        showDebug(scrapedData);
    } catch (err) {
        showError(err.message);
    }
}

function populatePreview(data) {
    fieldType.value   = data.type   || 'etw';
    fieldStatus.value = data.status || 'check';
    fieldStreet.value = data.street || '';
    fieldZip.value    = data.zip    || '';
    fieldCity.value   = data.city   || '';
    fieldPrice.value  = data.price  != null ? data.price : '';
    fieldSize.value   = data.size_sqm != null ? data.size_sqm : '';
    fieldRooms.value  = data.rooms  || '';
    fieldYear.value   = data.year_built != null ? data.year_built : '';

    // Highlight required empty fields
    [fieldZip, fieldCity].forEach(f => {
        f.classList.toggle('required-empty', !f.value.trim());
    });
}

// ── Import ─────────────────────────────────────────────────────────────────
async function importProperty() {
    const zip  = fieldZip.value.trim();
    const city = fieldCity.value.trim();

    if (!zip || !city) {
        [fieldZip, fieldCity].forEach(f => {
            f.classList.toggle('required-empty', !f.value.trim());
        });
        fieldZip.focus();
        return;
    }

    const { apiUrl, apiToken } = await api.storage.sync.get(['apiUrl', 'apiToken']);

    if (!apiUrl || !apiToken) {
        showError('Kein API-URL oder Token konfiguriert. Bitte zuerst die Einstellungen ausfüllen.');
        return;
    }

    showState('Importing');

    const payload = {
        status:      fieldStatus.value,
        type:        fieldType.value,
        source:      scrapedData?.source     || 'sonstige',
        source_url:  scrapedData?.source_url || currentTab.url,
        street:      fieldStreet.value.trim() || null,
        zip:         zip,
        city:        city,
        price:       fieldPrice.value !== '' ? parseInt(fieldPrice.value, 10) : null,
        size_sqm:    fieldSize.value  !== '' ? parseInt(fieldSize.value,  10) : null,
        rooms:       fieldRooms.value.trim() || null,
        year_built:  fieldYear.value  !== '' ? parseInt(fieldYear.value,  10) : null,
        notes:       scrapedData?.notes || null,
    };

    try {
        const res = await fetch(`${apiUrl}/api/properties`, {
            method:  'POST',
            headers: {
                'Content-Type':  'application/json',
                'Authorization': `Bearer ${apiToken}`,
                'Accept':        'application/json',
            },
            body: JSON.stringify(payload),
        });

        if (res.status === 201) {
            const body = await res.json();
            linkProperty.href = body.url || `${apiUrl}/properties/${body.id}/edit`;
            showState('Success');
        } else {
            const body = await res.json().catch(() => ({}));
            const msg  = body.message || body.error || `HTTP ${res.status}`;
            const details = body.errors
                ? '\n' + Object.values(body.errors).flat().join('\n')
                : '';
            throw new Error(msg + details);
        }
    } catch (err) {
        showError(err.message);
    }
}

// ── Debug modal ────────────────────────────────────────────────────────────
const debugBackdrop = document.getElementById('debugBackdrop');
const debugJson     = document.getElementById('debugJson');

function showDebug(data) {
    debugJson.textContent = JSON.stringify(data, null, 2);
    debugBackdrop.classList.add('visible');
}

function hideDebug() {
    debugBackdrop.classList.remove('visible');
}

document.getElementById('btnDebugClose').addEventListener('click', hideDebug);

document.getElementById('btnDebugProceed').addEventListener('click', hideDebug);

document.getElementById('btnDebugCopy').addEventListener('click', () => {
    navigator.clipboard.writeText(debugJson.textContent).then(() => {
        const btn = document.getElementById('btnDebugCopy');
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = '⎘'; }, 1500);
    });
});

function showError(msg) {
    errorMessage.textContent = msg;
    showState('Error');
}

// ── Event listeners ────────────────────────────────────────────────────────
document.getElementById('btnSettings').addEventListener('click', () => {
    api.runtime.openOptionsPage();
});

document.getElementById('btnConfigLink').addEventListener('click', () => {
    api.runtime.openOptionsPage();
});

document.getElementById('btnScrape').addEventListener('click', scrape);

document.getElementById('btnImport').addEventListener('click', importProperty);

document.getElementById('btnBack').addEventListener('click', () => {
    showState('Ready');
});

document.getElementById('btnRetry').addEventListener('click', () => {
    if (scrapedData) {
        showState('Preview');
    } else {
        showState('Ready');
    }
});

// Live validation on required fields
[fieldZip, fieldCity].forEach(f => {
    f.addEventListener('input', () => {
        f.classList.toggle('required-empty', !f.value.trim());
    });
});

// ── Boot ───────────────────────────────────────────────────────────────────
init();
