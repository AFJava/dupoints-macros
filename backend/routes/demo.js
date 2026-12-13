// (Written with help from Claude, an LLM.)
// "Try the demo" support: resets a shared demo account to fresh sample data, then signs
// the visitor in. The demo password stays on the server, so it never ships to the browser.
//
// Backend env vars:
//   DEMO_EMAIL                 email of the demo account (sign it up through the app first)
//   DEMO_PASSWORD              its password
//   SUPABASE_SERVICE_ROLE_KEY  optional: lets the server restore the demo login if a visitor
//                              changes its password or email. Never expose this key to the frontend.

const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const pool = require('../db');
const { PLANS, expectedRemaining } = require('../db/data/foodPointChart');

const router = express.Router();

const DEMO_PLAN = 'C'; // meal plan shown on the demo profile
const DAYS_OF_HISTORY = 21; // past days of sample meals (today gets a partial day)
const RESET_COOLDOWN_MS = 60 * 1000; // skip the reset if this instance just did one

let lastResetAt = 0;

function newAuthClient(key) {
    return createClient(process.env.SUPABASE_URL, key, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
}

// Meals for one day: [meal_type, time of day (UTC), number of items].
// 12:30 / 16:30 / 22:30 UTC = 7:30 am / 11:30 am / 5:30 pm in Durham, so every meal stays
// on the same calendar date that the date filters in the other routes use.
function mealsForDay(offset) {
    if (offset === 0) {
        // Today: breakfast and lunch only, so "what to eat next" has room left to suggest.
        return [['breakfast', '12:30', 1], ['lunch', '16:30', 2]];
    }
    const meals = [['breakfast', '12:30', 1], ['lunch', '16:30', 2], ['dinner', '22:30', 2]];
    if (offset % 3 === 1) meals.push(['snack', '20:00', 1]); // a snack every few days
    return meals;
}

// Replaces the demo user's profile and meal history with fresh sample data
async function resetDemoData(userId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Profile: a typical student who picked Plan C and is a little ahead of pace on points
        const plan = await client.query('SELECT id FROM meal_plans WHERE plan = $1', [`Plan ${DEMO_PLAN}`]);
        const planId = plan.rows[0]?.id ?? null;
        const expected = Math.max(0, expectedRemaining(DEMO_PLAN, new Date()) ?? 0);
        const balance = Math.round(expected * 1.06 * 100) / 100 || Math.round(PLANS[DEMO_PLAN].weekly * 100) / 100;

        await client.query(
            `INSERT INTO user_profiles (
                user_id, age, height_cm, body_weight_kg, activity_level, goal, meal_plan_id,
                target_calories, current_balance, balance_updated_at
            ) VALUES ($1, 20, 175, 72, 4, 'maintain', $2, NULL, $3, NOW())
            ON CONFLICT (user_id) DO UPDATE SET
                age = EXCLUDED.age,
                height_cm = EXCLUDED.height_cm,
                body_weight_kg = EXCLUDED.body_weight_kg,
                activity_level = EXCLUDED.activity_level,
                goal = EXCLUDED.goal,
                meal_plan_id = EXCLUDED.meal_plan_id,
                target_calories = NULL,
                current_balance = EXCLUDED.current_balance,
                balance_updated_at = NOW(),
                updated_at = NOW()`,
            [userId, planId, balance]
        );

        // Meal history: real menu items, picked at random each reset
        await client.query('DELETE FROM meal_logs WHERE user_id = $1', [userId]);
        const items = await client.query(
            `SELECT id FROM items
            WHERE name IS NOT NULL AND protein_g IS NOT NULL AND kcal BETWEEN 150 AND 750
            ORDER BY random() LIMIT 120`
        );
        if (items.rows.length === 0) throw new Error('No menu items to build demo meals from');

        const today = await client.query(
            `SELECT to_char((NOW() AT TIME ZONE 'America/New_York')::date, 'YYYY-MM-DD') AS day`
        );
        const [y, m, d] = today.rows[0].day.split('-').map(Number);

        const values = [];
        const params = [userId];
        let pick = 0;
        for (let offset = DAYS_OF_HISTORY; offset >= 0; offset--) {
            const day = new Date(Date.UTC(y, m - 1, d - offset)).toISOString().slice(0, 10);
            for (const [mealType, time, count] of mealsForDay(offset)) {
                for (let i = 0; i < count; i++) {
                    const itemId = items.rows[pick++ % items.rows.length].id;
                    const quantity = mealType === 'snack' || Math.random() > 0.2 ? 1 : 2;
                    params.push(itemId, mealType, quantity, `${day} ${time}:00+00`);
                    const n = params.length;
                    values.push(`($1, $${n - 3}, $${n - 2}, $${n - 1}, $${n})`);
                }
            }
        }
        await client.query(
            `INSERT INTO meal_logs (user_id, item_id, meal_type, quantity, meal_date) VALUES ${values.join(', ')}`,
            params
        );

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

// If a visitor changed the demo password or email, put them back (needs the service role key)
async function restoreDemoLogin(userId) {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return false;
    const { error } = await newAuthClient(key).auth.admin.updateUserById(userId, {
        email: process.env.DEMO_EMAIL,
        password: process.env.DEMO_PASSWORD,
        email_confirm: true
    });
    if (error) console.error('Could not restore the demo login:', error.message);
    return !error;
}

// POST /api/demo/start -> resets the demo data and returns a session for the demo account
router.post('/start', async (req, res) => {
    const email = process.env.DEMO_EMAIL;
    const password = process.env.DEMO_PASSWORD;
    if (!email || !password) {
        return res.status(503).json({ error: "The demo isn't available right now." });
    }

    try {
        const user = await pool.query('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
        if (user.rows.length === 0) {
            console.error('Demo account not found for DEMO_EMAIL');
            return res.status(503).json({ error: "The demo isn't available right now." });
        }
        const userId = user.rows[0].id;

        if (Date.now() - lastResetAt > RESET_COOLDOWN_MS) {
            await resetDemoData(userId);
            lastResetAt = Date.now();
        }

        const auth = newAuthClient(process.env.SUPABASE_ANON_KEY).auth;
        let { data, error } = await auth.signInWithPassword({ email, password });
        if (error && (await restoreDemoLogin(userId))) {
            ({ data, error } = await auth.signInWithPassword({ email, password }));
        }
        if (error || !data.session) {
            console.error('Demo sign-in failed:', error?.message);
            return res.status(503).json({ error: "The demo isn't available right now." });
        }

        res.status(200).json({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token
        });
    } catch (err) {
        console.error('Demo start error:', err);
        res.status(500).json({ error: "Couldn't start the demo. Try again in a moment." });
    }
});

module.exports = router;
