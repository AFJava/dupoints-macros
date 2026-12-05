const express = require('express'); // Import the Express library
const multer = require('multer'); // Handles photo uploads (npm install multer)
const pool = require('../db'); // Import the database connection pool from the db.js file
const router = express.Router(); // Create a new router object to handle routes related to photo meal logging
const authenticateUser = require('../middleware/authenticateUser');

// ---- Settings ----------------------------------------------------------------------------

// Which service identifies the food in the photo. Set PHOTO_PROVIDER in the server's .env:
//   demo       no AI and no key needed: returns example results so the full flow can be shown
//   gemini     Google's Gemini API (has a free tier, see the notes in the README/comments below)
//   anthropic  Claude (paid API)
// If PHOTO_PROVIDER isn't set, it uses anthropic when ANTHROPIC_API_KEY exists, otherwise demo.
// Keys are read from the server's environment (.env). Never put them in frontend code or git.
const VALID_PROVIDERS = ['demo', 'gemini', 'anthropic'];

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const DESCRIBE_MODEL = process.env.PHOTO_DESCRIBE_MODEL || 'claude-haiku-5-5'; // anthropic step 1: what foods are visible?
const SELECT_MODEL = process.env.PHOTO_SELECT_MODEL || 'claude-sonnet-5-5'; // anthropic step 2: which menu items are they?

// Gemini needs GEMINI_API_KEY and GEMINI_MODEL (copy a model name that has a free tier from Google AI Studio)
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // 4 MB (the frontend should shrink photos before uploading)
const MAX_FOODS = 8; // most distinct foods we look up from one photo
const MAX_TERMS = 6; // most search keywords used per food
const MAX_PER_FOOD = 8; // most menu candidates kept per food
const MAX_SHORTLIST = 25; // most menu candidates sent to the second model call
const MAX_SERVINGS = 5; // largest quantity the model can suggest for one item

// Simple per-user limit so one account can't run up a bill or use up a free quota
// (resets when the server restarts). Demo mode doesn't count because it costs nothing.
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const recentRequests = new Map(); // user id -> array of request times

// ---- Helpers -----------------------------------------------------------------------------

// Works out which provider to use, read at request time from the environment
function getProvider() {
    const chosen = (process.env.PHOTO_PROVIDER || '').trim().toLowerCase();
    if (chosen) return chosen;
    return process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'demo';
}

// Returns a problem description if the chosen provider isn't set up, otherwise null
function providerProblem(provider) {
    if (!VALID_PROVIDERS.includes(provider)) return 'PHOTO_PROVIDER must be one of: ' + VALID_PROVIDERS.join(', ');
    if (provider === 'anthropic' && !process.env.ANTHROPIC_API_KEY) return 'ANTHROPIC_API_KEY is missing';
    if (provider === 'gemini' && (!process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL)) {
        return 'GEMINI_API_KEY and GEMINI_MODEL are required';
    }
    return null;
}

// Returns true if the user is under the limit (and records this request)
function allowRequest(user_id) {
    const now = Date.now();
    const recent = (recentRequests.get(user_id) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) {
        recentRequests.set(user_id, recent);
        return false;
    }
    recent.push(now);
    recentRequests.set(user_id, recent);
    return true;
}

// Works out the real image type from the file's first bytes (the uploaded content type can be faked)
function detectImageType(buffer) {
    if (buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    if (buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
    if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
        return 'image/webp';
    }
    return null;
}

// Error that carries the status code and message we want the user to see
class PhotoLogError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const FRIENDLY_FAILURE = 'Could not analyze the photo. Please try again.';

// Anthropic: calls the model and forces it to answer through a tool, which gives structured JSON back
async function askAnthropic(model, photo, prompt, tool) {
    let response;
    try {
        response = await fetch(ANTHROPIC_URL, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-api-key': process.env.ANTHROPIC_API_KEY,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model,
                max_tokens: 1024,
                tools: [tool],
                tool_choice: { type: 'tool', name: tool.name },
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'image', source: { type: 'base64', media_type: photo.mediaType, data: photo.base64 } },
                            { type: 'text', text: prompt }
                        ]
                    }
                ]
            }),
            signal: AbortSignal.timeout(30000)
        });
    } catch (err) {
        console.error('Photo log: request to Anthropic failed', err);
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }

    if (!response.ok) {
        // The details stay in the server log; the user only sees a general message
        console.error('Photo log: Anthropic returned', response.status, await response.text().catch(() => ''));
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }

    const data = await response.json();
    const toolUse = (data.content || []).find((block) => block.type === 'tool_use');
    if (!toolUse || typeof toolUse.input !== 'object' || toolUse.input === null) {
        console.error('Photo log: Anthropic response had no tool result');
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }

    return toolUse.input;
}

// Gemini: asks for a JSON answer in the shape described by the tool's schema
async function askGemini(photo, prompt, tool) {
    const url = `${GEMINI_URL}/${encodeURIComponent(process.env.GEMINI_MODEL)}:generateContent`;

    let response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-goog-api-key': process.env.GEMINI_API_KEY
            },
            body: JSON.stringify({
                contents: [
                    {
                        role: 'user',
                        parts: [
                            { inline_data: { mime_type: photo.mediaType, data: photo.base64 } },
                            {
                                text:
                                    prompt +
                                    '\n\nRespond with only a JSON object that matches this JSON schema:\n' +
                                    JSON.stringify(tool.input_schema)
                            }
                        ]
                    }
                ],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
            }),
            signal: AbortSignal.timeout(30000)
        });
    } catch (err) {
        console.error('Photo log: request to Gemini failed', err);
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }

    if (!response.ok) {
        console.error('Photo log: Gemini returned', response.status, await response.text().catch(() => ''));
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }

    const data = await response.json();
    const text = ((data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [])
        .map((part) => part.text || '')
        .join('');

    try {
        // Models sometimes wrap JSON in ```json fences even when told not to
        const parsed = JSON.parse(text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim());
        if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
        return parsed;
    } catch (err) {
        console.error('Photo log: Gemini response was not valid JSON', text.slice(0, 200));
        throw new PhotoLogError(502, FRIENDLY_FAILURE);
    }
}

// Sends one photo plus a prompt to whichever provider is selected and returns the answer as an object
async function askVision(provider, anthropicModel, photo, prompt, tool) {
    if (provider === 'gemini') return askGemini(photo, prompt, tool);
    return askAnthropic(anthropicModel, photo, prompt, tool);
}

// Step 1: ask the model what distinct foods are in the photo, with menu-style search keywords
async function describeFoods(provider, restaurant, photo) {
    const tool = {
        name: 'describe_foods',
        description: 'Report the distinct foods or dishes visible in the photo.',
        input_schema: {
            type: 'object',
            properties: {
                foods: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            name: { type: 'string', description: 'Short name of the food, e.g. "chicken burrito bowl"' },
                            search_terms: {
                                type: 'array',
                                items: { type: 'string' },
                                description: '2 to 5 single lowercase words likely to appear in a dining menu name for this food'
                            }
                        },
                        required: ['name', 'search_terms']
                    }
                }
            },
            required: ['foods']
        }
    };

    const input = await askVision(
        provider,
        DESCRIBE_MODEL,
        photo,
        `This photo shows a meal from the dining location "${restaurant}". ` +
            'List each distinct food or dish you can see. Skip utensils, napkins, trays, and ' +
            'plain drinks. If the photo does not show food, return an empty list.',
        tool
    );

    return Array.isArray(input.foods) ? input.foods.slice(0, MAX_FOODS) : [];
}

// Keeps only plain lowercase letters and numbers, so the keywords are safe to search with
function cleanTerms(terms) {
    if (!Array.isArray(terms)) return [];
    const cleaned = terms
        .filter((t) => typeof t === 'string')
        .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, ''))
        .filter((t) => t.length >= 3 && t.length <= 20);
    return [...new Set(cleaned)].slice(0, MAX_TERMS);
}

// Finds menu items at this restaurant whose names contain the most of the keywords
async function findCandidates(restaurant, terms, limit) {
    if (terms.length === 0) return [];

    const params = [restaurant];
    const matches = terms.map((term) => {
        params.push(`%${term}%`);
        return `(name ILIKE $${params.length})::int`;
    });
    const score = matches.join(' + ');
    params.push(limit);

    const result = await pool.query(
        `SELECT id, name, restaurant, kcal, protein_g, carbs_g, total_fat_g, (${score}) AS score
        FROM items
        WHERE restaurant = $1
            AND name IS NOT NULL
            AND (${score}) > 0
        ORDER BY score DESC, name
        LIMIT $${params.length}`,
        params
    );

    return result.rows;
}

// Step 2: show the model the photo plus the shortlist, and have it pick which items are really there
async function chooseItems(provider, restaurant, photo, shortlist) {
    const tool = {
        name: 'select_items',
        description: 'Report which of the listed menu items appear in the photo.',
        input_schema: {
            type: 'object',
            properties: {
                matches: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            item_id: { type: 'integer', description: 'The id of a listed menu item' },
                            count: {
                                type: 'integer',
                                description: 'How many separate servings of this item are visible (1 if unsure)'
                            },
                            confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
                        },
                        required: ['item_id', 'count', 'confidence']
                    }
                }
            },
            required: ['matches']
        }
    };

    const menuList = shortlist.map((item) => `${item.id}: ${item.name} (${Math.round(item.kcal)} kcal)`).join('\n');

    const input = await askVision(
        provider,
        SELECT_MODEL,
        photo,
        `This photo shows a meal from "${restaurant}". Here are possible menu items:\n\n${menuList}\n\n` +
            'Choose the items that are actually in the photo. Only use ids from the list. ' +
            'If none of them match, return an empty list.',
        tool
    );

    return Array.isArray(input.matches) ? input.matches : [];
}

// Demo mode: no AI is involved. It picks a couple of real menu items from the chosen restaurant,
// using the photo's bytes so the same photo always gives the same example. This lets the whole
// flow (dropdown, upload, confirm, log) be shown without an API key.
async function demoMatches(restaurant, buffer) {
    const result = await pool.query(
        `SELECT id, name, restaurant, kcal, protein_g, carbs_g, total_fat_g
        FROM items
        WHERE restaurant = $1 AND name IS NOT NULL AND kcal IS NOT NULL
        ORDER BY id
        LIMIT 200`,
        [restaurant]
    );
    const rows = result.rows;
    if (rows.length === 0) return [];

    let hash = 0;
    for (const byte of buffer) hash = (hash * 31 + byte) >>> 0;

    const picks = new Map();
    for (let i = 0; i < 50 && picks.size < Math.min(2, rows.length); i++) {
        const row = rows[(hash + i * 7919) % rows.length];
        picks.set(row.id, row);
    }

    return [...picks.values()].map((item) => ({ item, quantity: 1, confidence: 'low' }));
}

// ---- Routes ------------------------------------------------------------------------------

// GET /api/photo-log/restaurants
// The list of restaurants for the dropdown
router.get('/restaurants', authenticateUser, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT DISTINCT restaurant FROM items WHERE restaurant IS NOT NULL ORDER BY restaurant`
        );
        res.status(200).json(result.rows.map((row) => row.restaurant));
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

// Receives one photo in the "photo" field and turns upload problems into friendly errors
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 }
}).single('photo');

function handleUpload(req, res, next) {
    upload(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(400).json({ error: 'Photo must be 4 MB or smaller' });
            }
            return res.status(400).json({ error: 'Could not read the uploaded photo' });
        }
        next();
    });
}

// POST /api/photo-log/identify
// multipart form: photo (image file) and restaurant (name from the dropdown)
// Returns suggested menu items for the user to confirm. Nothing is saved here; the frontend
// logs the confirmed items with the normal POST /api/meal-logs.
// The response includes provider and demo, so the UI can show a notice in demo mode.
router.post('/identify', authenticateUser, handleUpload, async (req, res) => {
    try {
        const user_id = req.user.id;

        const provider = getProvider();
        const problem = providerProblem(provider);
        if (problem) {
            console.error('Photo log is not set up:', problem);
            return res.status(503).json({ error: 'Photo logging is not set up on this server' });
        }

        // Validate the restaurant against the real list
        const restaurant = typeof req.body.restaurant === 'string' ? req.body.restaurant.trim() : '';
        if (!restaurant) {
            return res.status(400).json({ error: 'Choose a restaurant' });
        }

        const restaurantResult = await pool.query(
            'SELECT 1 FROM items WHERE restaurant = $1 LIMIT 1',
            [restaurant]
        );
        if (restaurantResult.rows.length === 0) {
            return res.status(400).json({ error: 'Unknown restaurant' });
        }

        // Validate the photo
        if (!req.file) {
            return res.status(400).json({ error: 'Attach a photo' });
        }

        const mediaType = detectImageType(req.file.buffer);
        if (!mediaType) {
            return res.status(400).json({ error: 'Photo must be a JPEG, PNG, or WebP image' });
        }

        // Demo mode: no AI call, so no limit and nothing leaves the server
        if (provider === 'demo') {
            const matches = await demoMatches(restaurant, req.file.buffer);
            return res.status(200).json({
                restaurant,
                provider,
                demo: true,
                detected: matches.map((m) => m.item.name),
                matches,
                unmatched: []
            });
        }

        if (!allowRequest(user_id)) {
            return res.status(429).json({ error: 'Too many photo requests. Try again later.' });
        }

        const photo = { mediaType, base64: req.file.buffer.toString('base64') };

        // Step 1: what foods are in the photo?
        const foods = await describeFoods(provider, restaurant, photo);
        const detected = foods
            .map((food) => (typeof food.name === 'string' ? food.name.trim().slice(0, 80) : ''))
            .filter(Boolean);

        // Step 2: find real menu items that could match each food (the shortlist)
        const perFood = Math.min(MAX_PER_FOOD, Math.max(3, Math.floor(MAX_SHORTLIST / Math.max(foods.length, 1))));
        const shortlist = new Map();
        const unmatched = [];

        for (const food of foods) {
            const name = typeof food.name === 'string' ? food.name.trim().slice(0, 80) : '';
            const candidates = await findCandidates(restaurant, cleanTerms(food.search_terms), perFood);

            if (candidates.length === 0) {
                if (name) unmatched.push(name);
                continue;
            }

            for (const candidate of candidates) {
                if (shortlist.size < MAX_SHORTLIST && !shortlist.has(candidate.id)) {
                    shortlist.set(candidate.id, candidate);
                }
            }
        }

        if (shortlist.size === 0) {
            return res.status(200).json({ restaurant, provider, demo: false, detected, matches: [], unmatched });
        }

        // Step 3: the model looks at the photo again, choosing only from the shortlist
        const chosen = await chooseItems(provider, restaurant, photo, [...shortlist.values()]);

        // Never trust the model blindly: drop unknown ids and repeats, and keep counts sensible
        const seen = new Set();
        const matches = [];
        for (const choice of chosen) {
            const item = shortlist.get(choice.item_id);
            if (!item || seen.has(item.id)) continue;
            seen.add(item.id);

            const count = Number.isInteger(choice.count) ? Math.min(Math.max(choice.count, 1), MAX_SERVINGS) : 1;
            const confidence = ['high', 'medium', 'low'].includes(choice.confidence) ? choice.confidence : 'low';
            const { score, ...itemFields } = item; // the search score is internal

            matches.push({ item: itemFields, quantity: count, confidence });
        }

        res.status(200).json({ restaurant, provider, demo: false, detected, matches, unmatched });
    } catch (err) {
        if (err instanceof PhotoLogError) {
            return res.status(err.status).json({ error: err.message });
        }
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

module.exports = router;
