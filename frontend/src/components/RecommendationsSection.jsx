// Menu recommendations: items that fit what's left of today's targets or nutrition goal

import { useEffect, useState } from "react";
import { getJson, localDateString } from "../lib/api.js";

// Goal options are listed, keys match the goals in routes/recommendations.js.
const GOALS = [
  { key: "for_you", label: "For you" },
  { key: "high_protein", label: "High protein" },
  { key: "low_carb", label: "Low carb" },
  { key: "low_calorie", label: "Low calorie" },
  { key: "high_fiber", label: "High fiber" },
  { key: "low_sodium", label: "Low sodium" },
];

const formatNumber = (n) => Math.round(Number(n)).toLocaleString("en-US");

export default function RecommendationsSection({ onLogItem }) {
  const [goal, setGoal] = useState("for_you");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  // Load the recommendations when goal changes
  useEffect(() => {
    let cancelled = false;
    setError("");

    getJson(`/api/recommendations?goal=${goal}&date=${localDateString()}&limit=6`)
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setError(err.message);
      });

    return () => {
      cancelled = true;
    };
  }, [goal]);

  // Show the loading message 
  const loading = !error && (!result || result.goal !== goal);
  const today = result && result.goal === "for_you" ? result.today : null;

  return (
    <>
      <div className="dm-section-head">
        <div>
          <h2 className="dm-section-title">What to eat next</h2>
          <p className="dm-section-sub">
            Menu items that fit what you have left today, or a nutrition goal.
          </p>
        </div>
        <div
          className="dm-segmented"
          role="group"
          aria-label="Recommendation type"
          style={{ flexWrap: "wrap" }}
        >
          {GOALS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={goal === option.key}
              onClick={() => setGoal(option.key)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="dm-alert dm-alert-error" role="alert">
          Couldn't load recommendations: {error}
        </p>
      )}

      {loading && <p className="dm-empty">Loading recommendations…</p>}

      {!loading && !error && result && (
        <>
          <p className="dm-hint" aria-live="polite">
            {result.description}.
            {today && (
              <>
                {" "}
                Left today: {formatNumber(today.remaining.calories)} kcal ·{" "}
                {formatNumber(today.remaining.protein)} g protein
                {today.source === "default" && " (standard 2,000-calorie targets)"}.
              </>
            )}
          </p>

          {result.recommendations.length === 0 ? (
            <p className="dm-empty">No menu items matched right now.</p>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
                gap: 16,
              }}
            >
              {result.recommendations.map((item) => (
                <section className="dm-card" key={item.id}>
                  <p className="dm-result-name">{item.name}</p>
                  <p className="dm-result-meta">{item.restaurant}</p>
                  <p className="dm-result-meta">
                    <strong>{formatNumber(item.kcal)} kcal</strong> ·{" "}
                    {formatNumber(item.protein_g)} g protein · {formatNumber(item.carbs_g)} g carbs ·{" "}
                    {formatNumber(item.total_fat_g)} g fat
                  </p>
                  {onLogItem && (
                    <button
                      type="button"
                      className="dm-btn dm-btn-secondary dm-btn-sm"
                      onClick={() => onLogItem(item)}
                      style={{ marginTop: 12 }}
                    >
                      Log this
                    </button>
                  )}
                </section>
              ))}
            </div>
          )}

          <p className="dm-hint">
            Based on each menu item's listed nutrition and your estimated targets. Not medical advice.
          </p>
        </>
      )}
    </>
  );
}
