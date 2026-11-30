const express = require('express'); // Import the Express library
const pool = require('../db'); // Import the database connection pool from the db.js file
const { isValidDate } = require('../utils/dateUtils');
const router = express.Router(); // Create a new router object to handle routes related to meal logs
const authenticateUser = require('../middleware/authenticateUser');

const validMealTypes = ['breakfast', 'lunch', 'dinner', 'snack'];

// GET /api/meal-logs
router.get('/', authenticateUser, async (req, res) => {
    try {
        const user_id = req.user.id;

        // Retrieve the user's meal logs and their corresponding food information.
        const result = await pool.query(
            `SELECT
                ml.id,
                ml.item_id,
                ml.quantity,
                ml.meal_date,
                ml.meal_type,
                i.name,
                i.restaurant,
                i.kcal,
                i.protein_g,
                i.carbs_g,
                i.total_fat_g
            FROM meal_logs ml
            JOIN items i ON i.id = ml.item_id
            WHERE ml.user_id = $1
            ORDER BY ml.meal_date DESC`,
            [user_id]
        );

        res.status(200).json(result.rows);

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});


// POST /api/meal-logs
router.post('/', authenticateUser, async (req, res) => {
    try {
        const user_id = req.user.id;
        const { item_id, quantity, meal_date, meal_type } = req.body;
        
        // Validate that quantity is a positive number
        if (!Number.isFinite(quantity) || quantity <= 0) {
            return res.status(400).json({
                error: 'Quantity must be a positive number'
            });
        }

        // Validate that meal_type is one of the valid options
        if (!validMealTypes.includes(meal_type)) {
            return res.status(400).json({
                error: 'Invalid meal type. Must be one of: breakfast, lunch, dinner, snack'
            });
        }

        // Validate that meal_date is a valid date
        if(!isValidDate(meal_date)) {
            return res.status(400).json({
                error: 'Meal date must be a valid calendar date'
            });
        }

        // Validate that item_id is an integer
        if(!Number.isSafeInteger(item_id) || item_id <= 0) {
            return res.status(400).json({
                error: 'Item ID must be a positive integer'
            });
        }

        // Check if the item exists in the database
        const itemResult = await pool.query('SELECT id FROM items WHERE id = $1', [item_id]);
        if (itemResult.rows.length === 0) {
            return res.status(404).json({
                error: 'Item not found'
            });
        }

        // Insert the meal log into the database
        const result = await pool.query(
            `INSERT INTO meal_logs (
            user_id, 
            item_id, 
            quantity, 
            meal_date, 
            meal_type
            ) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [user_id, item_id, quantity, meal_date, meal_type]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

// DELETE /api/meal-logs/:id
router.delete('/:id', authenticateUser, async (req, res) => {
    try {
        const user_id = req.user.id;
        const { id } = req.params;

        // Validate that id is a UUID (meal_logs.id is a uuid column)
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidPattern.test(id)) {
            return res.status(400).json({ error: 'Invalid meal log ID' });
        }

        // Only delete the log if it belongs to the logged-in user
        const result = await pool.query(
            'DELETE FROM meal_logs WHERE id = $1 AND user_id = $2 RETURNING id',
            [id, user_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Meal log not found' });
        }

        res.status(204).end();
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

module.exports = router;