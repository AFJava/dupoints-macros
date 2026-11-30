// (Written with help from Claude, an LLM.)
// Dashboard card listing everything logged today, with a delete button on each item
// so a meal logged by mistake can be removed right away.

import { useEffect, useState } from "react";
import { getJson, localDateString } from "../lib/api.js";
import { deleteMealLog } from "../lib/mealLogs.js";
import DeleteMealButton from "./DeleteMealButton.jsx";

const MEAL_TYPE_ORDER = ["breakfast", "lunch", "dinner", "snack"];

function mealTypeRank(type) {
  const index = MEAL_TYPE_ORDER.indexOf(type);
  return index === -1 ? MEAL_TYPE_ORDER.length : index;
}

const mealCalories = (meal) => Number(meal.kcal || 0) * Number(meal.quantity || 1);
const formatKcal = (n) => Math.round(n).toLocaleString("en-US");

// onChanged is called after a delete so the parent can refresh totals and food points.
export default function TodaysMealsCard({ onChanged }) {
  const [meals, setMeals] = useState(null);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function loadToday() {
      try {
        const today = localDateString();
        const logs = await getJson("/api/meal-logs");
        const todays = logs
          .filter((log) => log.meal_date.slice(0, 10) === today)
          .sort((a, b) => mealTypeRank(a.meal_type) - mealTypeRank(b.meal_type));
        if (!cancelled) setMeals(todays);
      } catch (err) {
        console.error(err);
        if (!cancelled) setError(err.message);
      }
    }
    loadToday();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDelete(meal) {
    setDeletingId(meal.id);
    setError("");
    try {
      await deleteMealLog(meal.id);
      setMeals((prev) => prev.filter((m) => m.id !== meal.id));
      onChanged?.(meal);
    } catch (err) {
      console.error(err);
      setError(err.message || "Couldn't delete that meal. Try again.");
    } finally {
      setDeletingId(null);
    }
  }

  const total = (meals ?? []).reduce((sum, meal) => sum + mealCalories(meal), 0);

  return (
    <section className="dm-card dm-today-card">
      <div className="dm-card-head">
        <h2 className="dm-card-title">Today's meals</h2>
        {meals?.length > 0 && <span className="dm-chip dm-chip-blue">{formatKcal(total)} kcal</span>}
      </div>

      {error && (
        <p className="dm-alert dm-alert-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}

      {!meals && !error ? (
        <p className="dm-empty">Loading today's meals…</p>
      ) : meals?.length === 0 ? (
        <p className="dm-empty">Nothing logged yet today.</p>
      ) : (
        meals?.map((meal) => {
          const known = MEAL_TYPE_ORDER.includes(meal.meal_type);
          return (
            <div className="dm-meal-row" key={meal.id}>
              <span className={`dm-tag${known ? ` dm-tag-${meal.meal_type}` : ""}`}>
                {known ? meal.meal_type : "Other"}
              </span>
              <div>
                <p className="dm-meal-name">{meal.name}</p>
                <p className="dm-meal-meta">
                  {meal.restaurant} · Quantity: {Number(meal.quantity).toFixed(2)}
                </p>
              </div>
              <p className="dm-meal-kcal">{formatKcal(mealCalories(meal))} kcal</p>
              <DeleteMealButton
                meal={meal}
                busy={deletingId === meal.id}
                onDelete={handleDelete}
              />
            </div>
          );
        })
      )}
    </section>
  );
}
