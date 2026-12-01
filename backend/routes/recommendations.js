const express = require('express'); // Import the Express library
const pool = require('../db'); // Import the database connection pool from the db.js file
const { isValidDate } = require('../utils/dateUtils');
const router = express.Router(); // Create a new router object to handle routes related to recommendations
const authenticateUser = require('../middleware/authenticateUser');
const { dailyTargets } = require('../utils/nutritionTargets');

// Fallback when the user hasn't saved a profile yet will be the FDA Daily Values for 2,000 calories goal
const DEFAULT_TARGETS = { calories: 2000, protein_g: 50, carbs_g: 275, fat_g: 78, fiber_g: 28 };
const MIN_ITEM_KCAL = 100;

// Fixed goals: thresholds set based on dietary standards, like 10g per 100 calories is high protein
const goals = {
    high_protein: {
        label: 'High protein',
        description: 'At least 10g of protein, ranked by the most protein per calorie',
        where: 'protein_g >= 10 AND kcal >= 100',
        orderBy: 'protein_g * 4.0 / kcal DESC'
    },
    low_carb: {
        label: 'Low carb',
        description: '15g of carbs or less, ranked by the fewest carbs',
        where: 'carbs_g <= 15 AND kcal >= 100',
        orderBy: 'carbs_g ASC, protein_g DESC'
    },
    low_calorie: {
        label: 'Low calorie',
        description: '100 to 400 calories with at least 5g of protein, ranked by the least calories',
        where: 'kcal BETWEEN 100 AND 400 AND protein_g >= 5',
        orderBy: 'kcal ASC'
    },
    high_fiber: {
        label: 'High fiber',
        description: 'At least 5g of fiber, ranked by the most fiber',
        where: 'fiber_g >= 5 AND kcal >= 100',
        orderBy: 'fiber_g DESC'
    },
    low_sodium: {
        label: 'Low sodium',
        description: '300mg of sodium or less, ranked by the least sodium',
        where: 'sodium_mg <= 300 AND kcal >= 100',
        orderBy: 'sodium_mg ASC'
    }
};

const validGoals = ['for_you', ...Object.keys(goals)];

// Works out what the user still has left for the day using their daily targets minus what they've logged.
async function getRemainingToday(user_id, date) {
    // Targets come from the saved profile 
    const profileResult = await pool.query(
        `SELECT age, height_cm, body_weight_kg, activity_level, goal, target_calories
        FROM user_profiles
        WHERE user_id = $1`,
        [user_id]
    );

    let targets;
    let source;
    if (profileResult.rows.length > 0) {
        targets = dailyTargets(profileResult.rows[0]);
        source = targets.source;
    } else {
        targets = DEFAULT_TARGETS;
        source = 'default';
    }

    // Everything logged on a specific day
    const eatenResult = await pool.query(
        `SELECT
            COALESCE(SUM(i.kcal * ml.quantity), 0) AS calories,
            COALESCE(SUM(i.protein_g * ml.quantity), 0) AS protein,
            COALESCE(SUM(i.carbs_g * ml.quantity), 0) AS carbs,
            COALESCE(SUM(i.total_fat_g * ml.quantity), 0) AS fat,
            COALESCE(SUM(i.fiber_g * ml.quantity), 0) AS fiber
        FROM meal_logs ml
        JOIN items i ON i.id = ml.item_id
        WHERE ml.user_id = $1
            AND ml.meal_date >= $2::date
            AND ml.meal_date < ($2::date + INTERVAL '1 day')`,
        [user_id, date]
    );

    const row = eatenResult.rows[0];
    const eaten = {
        calories: Number(row.calories),
        protein: Number(row.protein),
        carbs: Number(row.carbs),
        fat: Number(row.fat),
        fiber: Number(row.fiber)
    };

    // Remaining never goes below zero 
    const left = (target, amount) => Math.max(0, Math.round(target - amount));
    const remaining = {
        calories: left(targets.calories, eaten.calories),
        protein: left(targets.protein_g, eaten.protein),
        carbs: left(targets.carbs_g, eaten.carbs),
        fat: left(targets.fat_g, eaten.fat),
        fiber: left(targets.fiber_g, eaten.fiber)
    };

    return {
        source,
        targets: {
            calories: targets.calories,
            protein: targets.protein_g,
            carbs: targets.carbs_g,
            fat: targets.fat_g,
            fiber: targets.fiber_g
        },
        eaten: Object.fromEntries(Object.entries(eaten).map(([k, v]) => [k, Math.round(v)])),
        remaining
    };
}

// GET /api/recommendations?goal=for_you&date=YYYY-MM-DD&restaurant=...&limit=5
router.get('/', authenticateUser, async (req, res) => {
    try {
        const user_id = req.user.id;
        const { goal, restaurant, date } = req.query;

        // Validate that goal
        if (typeof goal !== 'string' || !validGoals.includes(goal)) {
            return res.status(400).json({
                error: 'Invalid goal. Must be one of: ' + validGoals.join(', ')
            });
        }

        // Validate limit 
        let limit = 5;
        if (req.query.limit !== undefined) {
            limit = Number(req.query.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
                return res.status(400).json({
                    error: 'Limit must be a whole number from 1 to 20'
                });
            }
        }

        // Validate date if given or use today's date
        if (date !== undefined && !isValidDate(date)) {
            return res.status(400).json({ error: 'Date must be a valid calendar date' });
        }

        // Validate the optional restaurant filter
        if (restaurant !== undefined && (typeof restaurant !== 'string' || !restaurant.trim())) {
            return res.status(400).json({ error: 'Restaurant must be a non-empty string' });
        }

        const params = [];
        const addParam = (value) => {
            params.push(value);
            return `$${params.length}`;
        };

        let label;
        let description;
        let where;
        let orderBy;
        let today = null;

        if (goal === 'for_you') {
            today = await getRemainingToday(user_id, date ?? new Date().toISOString().slice(0, 10));
            label = 'For you';

            // Not enough calories left for a full item
            if (today.remaining.calories < MIN_ITEM_KCAL) {
                return res.status(200).json({
                    goal,
                    label,
                    description: "You're at or near today's calorie goal, so nothing fits right now",
                    today,
                    recommendations: []
                });
            }

            // Items must fit in the calories that are left
            where = `kcal BETWEEN ${MIN_ITEM_KCAL} AND ${addParam(today.remaining.calories)}::float8`;

            if (today.remaining.protein >= 5) {
                description = `Fits your ${today.remaining.calories} remaining calories and helps with your ${today.remaining.protein}g of remaining protein`;
                orderBy = `LEAST(protein_g, ${addParam(today.remaining.protein)}::float8) DESC, kcal ASC`;
            } else {
                // Protein is covered, fiber instead is the focus
                description = `Fits your ${today.remaining.calories} remaining calories, ranked by fiber`;
                orderBy = 'fiber_g DESC NULLS LAST, kcal ASC';
            }
        } else {
            label = goals[goal].label;
            description = goals[goal].description;
            where = goals[goal].where;
            orderBy = goals[goal].orderBy;
        }

        const restaurantFilter = restaurant !== undefined
            ? `AND restaurant = ${addParam(restaurant.trim())}`
            : '';
        const limitParam = addParam(limit);

        const result = await pool.query(
            `SELECT id, name, restaurant, serving_size_g, kcal, protein_g, carbs_g,
                total_fat_g, fiber_g, sodium_mg
            FROM items
            WHERE name IS NOT NULL
                AND ${where}
                ${restaurantFilter}
            ORDER BY ${orderBy}, id
            LIMIT ${limitParam}`,
            params
        );

        const response = { goal, label, description, recommendations: result.rows };
        if (today) response.today = today;

        res.status(200).json(response);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

module.exports = router;
