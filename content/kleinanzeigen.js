// Content script for kleinanzeigen.de property listings
// Kleinanzeigen uses server-rendered HTML with stable IDs and class names.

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
    const n = Math.round(parseFloat(match[0].replace(/\./g, '').replace(',', '.')));
    return isNaN(n) ? null : n;
}

function parseSqm(str) {
    if (!str) return null;
    const match = str.match(/(\d+(?:[,.]\d+)?)\s*m²/i);
    if (!match) return null;
    return Math.round(parseFloat(match[1].replace(',', '.'))) || null;
}

function parseRooms(str) {
    if (!str) return null;
    const match = str.match(/(\d+(?:[,.]\d+)?)/);
    return match ? match[1].replace('.', ',') : null;
}

function parseYear(str) {
    if (!str) return null;
    const match = str.match(/\b(1[89]\d{2}|20[012]\d)\b/);
    return match ? parseInt(match[1], 10) : null;
}

// ── Address parsing ────────────────────────────────────────────────────────

function parseAddress(locationText) {
    // Kleinanzeigen locality format: "80331 München" or "Maxvorstadt, München" or "80331 München - Maxvorstadt"
    const result = { street: null, zip: null, city: null, district: null };

    const zipCity = locationText.match(/(\d{5})\s+([^,\-\n]+)/);
    if (zipCity) {
        result.zip  = zipCity[1];
        result.city = zipCity[2].trim();
        // District comes after dash
        const district = locationText.match(/[-–]\s*([A-Za-zÄÖÜäöüß\s]+)$/);
        if (district) result.district = district[1].trim();
    } else {
        // No zip, try "City - District" or just "City"
        const parts = locationText.split(/[,\-–]/).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 1) result.city = parts[0];
        if (parts.length >= 2) result.district = parts[1];
    }

    return result;
}

// ── Main scraper ───────────────────────────────────────────────────────────

function scrape() {
    const data = {
        status:     'check',
        source:     'kleinanzeigen',
        source_url: location.href,
        type:       null,
        street:     null,
        zip:        null,
        city:       null,
        district:   null,
        price:      null,
        size_sqm:   null,
        rooms:      null,
        year_built: null,
        notes:      null,
    };

    // ── Price ─────────────────────────────────────────────────────────────
    // Kleinanzeigen uses #viewad-price and also structured data
    data.price = parsePrice(text('#viewad-price'))
              || parsePrice(text('[class*="price-container"]'))
              || parsePrice(text('[itemprop="price"]'));

    // ── Location ──────────────────────────────────────────────────────────
    const locality = text('#viewad-locality')
                  || text('[itemprop="addressLocality"]')
                  || text('[class*="locality"]');
    if (locality) {
        const addr = parseAddress(locality);
        data.zip      = addr.zip;
        data.city     = addr.city;
        data.district = addr.district;
    }

    // ── Description ──────────────────────────────────────────────────────
    const desc = document.querySelector('#viewad-description-text, [itemprop="description"]');
    if (desc) data.notes = desc.innerText.trim().slice(0, 2000);

    // ── Attribute details (Zimmer, m², Baujahr, Etage, …) ─────────────────
    // Kleinanzeigen lists attributes as key/value rows in #viewad-details
    const details = document.querySelectorAll('#viewad-details li, .attributelist li, [class*="attributelist"] li');
    for (const li of details) {
        const t = li.textContent.trim();
        if (!data.size_sqm  && /m²|Wohnfläche/i.test(t)) data.size_sqm  = parseSqm(t);
        if (!data.rooms     && /Zimmer/i.test(t))         data.rooms     = parseRooms(t.match(/(\d+(?:[,.]\d+)?)/)?.[1] || '');
        if (!data.year_built && /Baujahr/i.test(t))       data.year_built = parseYear(t);
    }

    // ── Full-text fallback ────────────────────────────────────────────────
    if (!data.size_sqm || !data.rooms || !data.year_built) {
        const body = (data.notes || '') + document.body.innerText;

        if (!data.size_sqm) {
            const m = body.match(/(\d+(?:[,.]\d+)?)\s*m²/i);
            if (m) data.size_sqm = parseSqm(m[0]);
        }
        if (!data.rooms) {
            const m = body.match(/(\d+(?:[,.]\d+)?)\s*Zimmer/i);
            if (m) data.rooms = parseRooms(m[1]);
        }
        if (!data.year_built) {
            const m = body.match(/Baujahr\D{0,20}?(\b(?:19|20)\d{2}\b)/i);
            if (m) data.year_built = parseInt(m[1], 10);
        }
    }

    // ── Property type inference ───────────────────────────────────────────
    const title = (text('#viewad-title') || document.title).toLowerCase();
    if (/mehrfamilienhaus|mfh/.test(title))              data.type = 'mfh';
    else if (/haus|einfamilienhaus|villa|efh|dhh/.test(title)) data.type = 'haus';
    else                                                  data.type = 'etw';

    return data;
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
