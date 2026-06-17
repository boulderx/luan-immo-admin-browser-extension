const api = typeof browser !== 'undefined' ? browser : chrome;

// ── Helpers ────────────────────────────────────────────────────────────────

function text(selector, root = document) {
    const el = root.querySelector(selector);
    return el ? el.textContent.trim() : null;
}

function parsePrice(str) {
    if (!str) return null;
    const match = str.match(/[\d.,]+/);
    if (!match) return null;
    const cleaned = match[0].replace(/\./g, '').replace(',', '.');
    const n = Math.round(parseFloat(cleaned));
    return isNaN(n) ? null : n;
}

function parseSqm(str) {
    if (!str) return null;
    const match = str.match(/(\d+(?:[,.]\d+)?)/);
    if (!match) return null;
    return Math.round(parseFloat(match[1].replace(',', '.'))) || null;
}

function parseRooms(val) {
    if (val == null) return null;
    // Accept number or string like 1.0 / 3.5 → return German decimal "3,5"
    const n = parseFloat(String(val).replace(',', '.'));
    if (isNaN(n)) return null;
    return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
}

// ── Source 1: window.IS24.expose JS object (most reliable) ────────────────

function extractFromIs24Global() {
    try {
        const expose = window?.IS24?.expose;
        if (!expose) return {};

        const svc  = expose.availableServicesData || {};
        const addr = expose.locationAddress       || {};

        const street = [addr.street, addr.houseNumber].filter(Boolean).join(' ') || null;

        return {
            street,
            zip:        addr.zip   || svc.zipCode || null,
            city:       addr.city  || null,
            price:      expose.purchasePrice ? (parseInt(expose.purchasePrice, 10) || null) : null,
            size_sqm:   svc.squareMeters     ? (Math.round(svc.squareMeters) || null)       : null,
            rooms:      svc.numberOfRooms    ? parseRooms(svc.numberOfRooms)                : null,
        };
    } catch {
        return {};
    }
}

// ── Source 2: JSON-LD RealEstateListing ────────────────────────────────────

function extractFromJsonLd() {
    const result = {};
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
            const items = [].concat(JSON.parse(script.textContent));
            for (const item of items) {
                if (item.address) {
                    result.street = result.street || item.address.streetAddress || null;
                    result.zip    = result.zip    || item.address.postalCode    || null;
                    result.city   = result.city   || item.address.addressLocality || null;
                }
                if (item.offers?.price) {
                    result.price = result.price || (parseInt(item.offers.price, 10) || null);
                }
            }
        } catch {}
    }
    return result;
}

// ── Source 3: data-qa DOM attributes ──────────────────────────────────────

function extractFromDom() {
    const qa = (name) => text(`[data-qa="${name}"]`);

    // Address: ".zip-region-and-country" contains "81675 München"
    let zip = null, city = null, street = null;
    const zipCity = document.querySelector('.zip-region-and-country');
    if (zipCity) {
        const m = zipCity.textContent.trim().match(/(\d{5})\s+(.+)/);
        if (m) { zip = m[1]; city = m[2].trim(); }
    }
    const streetEl = document.querySelector('[data-qa="is24qa-strasse"]')
                  || document.querySelector('.address-block');
    if (streetEl) street = streetEl.textContent.trim().split('\n')[0].trim() || null;

    // Key facts via data-qa
    const priceRaw  = qa('is24qa-kaufpreis') || qa('is24qa-kaltmiete');
    const sizeRaw   = qa('is24qa-wohnflaeche-ca') || qa('is24qa-wohnflaeche');
    const roomsRaw  = qa('is24qa-zimmer') || qa('is24qa-anzahl-zimmer');
    const yearRaw   = qa('is24qa-baujahr');

    // Description
    const notesEl = document.querySelector('[data-qa="is24qa-objektbeschreibung"]')
                 || document.querySelector('[data-qa="is24qa-beschreibung"]');
    const notes = notesEl ? notesEl.textContent.trim().slice(0, 2000) : null;

    return {
        street,
        zip,
        city,
        price:      parsePrice(priceRaw),
        size_sqm:   parseSqm(sizeRaw),
        rooms:      roomsRaw ? parseRooms(roomsRaw) : null,
        year_built: yearRaw  ? (parseInt(yearRaw, 10) || null) : null,
        notes,
    };
}

// ── Source 4: SSR frontend model for description ───────────────────────────

function extractDescriptionFromSsr() {
    try {
        const content = window?.IS24?.ssr?.frontendModel?.exposeContent;
        return content?.objectDescription?.trim().slice(0, 2000) || null;
    } catch {
        return null;
    }
}

// ── Source 5: Baujahr from body text fallback ──────────────────────────────

function extractYearFromBody() {
    const m = document.body.innerText.match(/Baujahr\D{0,20}?(\b(?:19|20)\d{2}\b)/i);
    return m ? parseInt(m[1], 10) : null;
}

// ── Property type from title ───────────────────────────────────────────────

function inferType() {
    const title = document.title.toLowerCase() + ' ' + (text('h1') || '').toLowerCase();
    if (/mehrfamilienhaus|mfh/.test(title))                        return 'mfh';
    if (/haus|einfamilienhaus|villa|efh|dhh|reihenhaus/.test(title)) return 'haus';
    return 'etw';
}

// ── Merge: earlier sources take priority ───────────────────────────────────

function merge(...sources) {
    const out = {};
    for (const src of sources) {
        for (const [k, v] of Object.entries(src)) {
            if (out[k] == null && v != null) out[k] = v;
        }
    }
    return out;
}

// ── Main scraper ───────────────────────────────────────────────────────────

function scrape() {
    const global  = extractFromIs24Global();
    const ld      = extractFromJsonLd();
    const dom     = extractFromDom();

    const merged = merge(global, ld, dom);

    // Notes: SSR model first, then DOM
    const notes = global.notes
               || extractDescriptionFromSsr()
               || dom.notes
               || null;

    // year_built not available in IS24 global or LD → only DOM + body
    const year_built = dom.year_built || extractYearFromBody() || null;

    return {
        status:     'check',
        type:       inferType(),
        source:     'is24',
        source_url: location.href,
        street:     merged.street     || null,
        zip:        merged.zip        || null,
        city:       merged.city       || null,
        price:      merged.price      || null,
        size_sqm:   merged.size_sqm   || null,
        rooms:      merged.rooms      || null,
        year_built,
        notes,
    };
}

// ── Message listener ───────────────────────────────────────────────────────

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === 'scrape') {
        try {
            sendResponse({ ok: true, data: scrape() });
        } catch (e) {
            sendResponse({ ok: false, error: e.message });
        }
    }
    return false;
});
