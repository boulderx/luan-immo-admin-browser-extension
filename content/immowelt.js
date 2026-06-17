// Content script for immowelt.de expose pages
// Note: API source field doesn't include 'immowelt'; using 'sonstige' until API is extended.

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

// ── JSON-LD extraction ─────────────────────────────────────────────────────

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
                if (item['floorSize']?.value) {
                    result.size_sqm = result.size_sqm || (parseInt(item['floorSize'].value, 10) || null);
                }
                if (item['numberOfRooms']) {
                    result.rooms = result.rooms || String(item['numberOfRooms']);
                }
            }
        } catch {}
    }
    return result;
}

// ── Main scraper ───────────────────────────────────────────────────────────

function scrape() {
    const data = {
        status:     'check',
        source:     'sonstige', // 'immowelt' not in API enum yet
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

    // JSON-LD
    const ld = extractFromJsonLd();
    Object.assign(data, ld);

    // ── Address ───────────────────────────────────────────────────────────
    if (!data.zip || !data.city) {
        const addrSelectors = [
            '[data-testid="address"]',
            '[class*="RealEstateAddress"]',
            '[class*="address"]',
            '.location-info',
            '.object-address',
        ];
        for (const sel of addrSelectors) {
            const el = document.querySelector(sel);
            if (!el) continue;
            const t = el.textContent.trim();
            const zipCity = t.match(/(\d{5})\s+([A-Za-zÄÖÜäöüß\s\-]+)/);
            if (zipCity) {
                data.zip  = data.zip  || zipCity[1];
                data.city = data.city || zipCity[2].trim().replace(/,.*$/, '');
            }
            const streetPart = t.split(/\d{5}/)[0].replace(/,\s*$/, '').trim();
            if (streetPart) data.street = data.street || streetPart;
            break;
        }
    }

    // ── Price ─────────────────────────────────────────────────────────────
    if (!data.price) {
        const priceSelectors = [
            '[data-testid="price"]',
            '[class*="EstateInfo--price"]',
            '[class*="price-information"]',
            '[class*="PriceSection"] [class*="value"]',
            '.price .value',
        ];
        for (const sel of priceSelectors) {
            const p = parsePrice(text(sel));
            if (p) { data.price = p; break; }
        }
    }

    // ── Key facts ─────────────────────────────────────────────────────────
    // Immowelt renders facts as label/value pairs in various containers
    const factContainerSelectors = [
        '[class*="EstateInfoItem"]',
        '[class*="FactItem"]',
        '[class*="KeyFact"]',
        '[data-testid*="fact"]',
        '.estate-info-item',
    ];

    for (const containerSel of factContainerSelectors) {
        for (const fact of document.querySelectorAll(containerSel)) {
            const t = fact.textContent;
            if (!data.size_sqm && /fläche|m²/i.test(t)) data.size_sqm = parseSqm(t);
            if (!data.rooms    && /zimmer/i.test(t))     data.rooms    = parseRooms(t.match(/(\d+(?:[,.]\d+)?)\s*Zimmer/i)?.[0] || t);
            if (!data.year_built && /baujahr/i.test(t))  data.year_built = parseYear(t);
        }
    }

    // ── Full-text fallback ────────────────────────────────────────────────
    if (!data.size_sqm || !data.rooms || !data.year_built) {
        const body = document.body.innerText;

        if (!data.size_sqm) {
            const m = body.match(/Wohnfläche\D{0,30}?(\d+(?:[,.]\d+)?)\s*m²/i)
                   || body.match(/(\d+(?:[,.]\d+)?)\s*m²\s*Wohnfläche/i);
            if (m) data.size_sqm = parseSqm(m[1] + ' m²');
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

    // ── Description ──────────────────────────────────────────────────────
    const descSelectors = [
        '[data-testid="description"]',
        '[class*="ObjectDescription"]',
        '[class*="description-text"]',
        '.description p',
    ];
    for (const sel of descSelectors) {
        const el = document.querySelector(sel);
        if (el) { data.notes = el.textContent.trim().slice(0, 2000); break; }
    }

    // ── Property type inference ───────────────────────────────────────────
    const title = document.title.toLowerCase();
    if (/mehrfamilienhaus|mfh/.test(title))              data.type = 'mfh';
    else if (/haus|einfamilienhaus|villa|efh|dhh|rh/.test(title)) data.type = 'haus';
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
