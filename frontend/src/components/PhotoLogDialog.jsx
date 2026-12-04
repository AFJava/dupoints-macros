// lets users log food from an image. First by picking their restaurant, then uploading the image, confirm suggested items, and log
// The suggestions come from POST /api/photo-log/identify. In demo mode the server returns example
// items instead of analyzing the photo, and this dialog shows that this is demo mode
// Code generated with help from LLM Claude

import { useEffect, useState } from "react";
import { authFetch, getJson, localDateString } from "../lib/api.js";
import { createMealLog } from "../lib/mealLogs.js";

const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"];
const MAX_SIDE = 1000; 

const formatNumber = (n) => Math.round(Number(n)).toLocaleString("en-US");
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const CONFIDENCE_LABELS = { high: "Looks good", medium: "Likely", low: "Not sure" };

function defaultMealType(date = new Date()) {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour < 10.5) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

// smaller photo for easier and chepaer uploading
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(url);

      const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not prepare the photo."))),
        "image/jpeg",
        0.85,
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("We couldn't read that image. Try a JPEG or PNG photo."));
    };

    img.src = url;
  });
}

// First choose a restaurant and a photo
function UploadStep({ onClose, onResult }) {
  const [restaurants, setRestaurants] = useState([]);
  const [restaurant, setRestaurant] = useState("");
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");

  // Load the restaurant list for the dropdown
  useEffect(() => {
    let cancelled = false;
    getJson("/api/photo-log/restaurants")
      .then((list) => {
        if (!cancelled) setRestaurants(list);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Show a preview of the chosen photo, and free its memory when it changes.
  useEffect(() => {
    if (!file) {
      setPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function handleIdentify(event) {
    event.preventDefault();
    if (!restaurant || !file) return;

    setAnalyzing(true);
    setError("");

    try {
      const photo = await shrinkPhoto(file);

      const form = new FormData();
      form.append("restaurant", restaurant);
      form.append("photo", photo, "meal.jpg");

      const response = await authFetch("/api/photo-log/identify", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) throw new Error(data.error || "Sorry! Could not identify the food.");

      onResult(data);
    } catch (err) {
      console.error(err);
      setError(err.message);
      setAnalyzing(false);
    }
  }

  return (
    <form onSubmit={handleIdentify}>
      <div className="dm-field">
        <label className="dm-label" htmlFor="dm-photo-restaurant">
          Where did you eat?
        </label>
        <select
          id="dm-photo-restaurant"
          className="dm-select"
          value={restaurant}
          onChange={(e) => setRestaurant(e.target.value)}
          required
        >
          <option value="">Pick a restaurant</option>
          {restaurants.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>

      <div className="dm-field" style={{ marginTop: 16 }}>
        <label className="dm-label" htmlFor="dm-photo-file">
          Photo of your meal
        </label>
        <input
          id="dm-photo-file"
          className="dm-input"
          type="file"
          accept="image/*"
          onChange={(e) => setFile(e.target.files[0] ?? null)}
          required
        />
      </div>

      {previewUrl && (
        <img
          src={previewUrl}
          alt="Your meal"
          style={{ display: "block", maxWidth: "100%", maxHeight: 240, marginTop: 16, borderRadius: 8 }}
        />
      )}

      <p className="dm-hint" style={{ marginTop: 12 }}>
        Your photo is sent to the server to find matching menu items and isn't saved.
      </p>

      {error && (
        <p className="dm-alert dm-alert-error" role="alert" style={{ marginTop: 16 }}>
          {error}
        </p>
      )}

      <div className="dm-modal-actions">
        <button type="button" className="dm-btn dm-btn-secondary" onClick={onClose} disabled={analyzing}>
          Cancel
        </button>
        <button type="submit" className="dm-btn dm-btn-primary" disabled={!restaurant || !file || analyzing}>
          {analyzing ? "Analyzing…" : "Identify food"}
        </button>
      </div>
    </form>
  );
}

// Second review the suggested items, adjust quantities, and log them.
function ReviewStep({ result, onStartOver, onClose, onLogged }) {
  const [items, setItems] = useState(() =>
    result.matches.map((match) => ({
      ...match.item,
      quantity: String(match.quantity),
      confidence: match.confidence,
    })),
  );
  const [mealType, setMealType] = useState(defaultMealType);
  const [date, setDate] = useState(localDateString);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const quantityOf = (item) => Number(item.quantity);
  const isValid = (item) => item.quantity.trim() !== "" && quantityOf(item) > 0 && quantityOf(item) <= 20;
  const allValid = items.length > 0 && items.every(isValid);

  function updateQuantity(id, quantity) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, quantity } : item)));
  }

  function removeItem(id) {
    setItems((current) => current.filter((item) => item.id !== id));
  }

  // Log the items one at a time. If one fails, the ones already logged are removed from the
  // list so trying again doesn't log them twice.
  async function handleLog(event) {
    event.preventDefault();
    if (!allValid) return;

    setSaving(true);
    setError("");

    const total = items.length;
    let logged = 0;

    for (const item of items) {
      try {
        await createMealLog({
          item_id: Number(item.id),
          quantity: quantityOf(item),
          meal_type: mealType,
          meal_date: date,
        });
        logged += 1;
        setItems((current) => current.filter((other) => other.id !== item.id));
      } catch (err) {
        setError(`Couldn't log ${item.name}: ${err.message}`);
        setSaving(false);
        return;
      }
    }

    onLogged({ name: total === 1 ? items[0].name : `${total} items` });
  }

  const totals = items.reduce(
    (sum, item) => {
      const qty = isValid(item) ? quantityOf(item) : 0;
      return {
        kcal: sum.kcal + Number(item.kcal || 0) * qty,
        protein: sum.protein + Number(item.protein_g || 0) * qty,
      };
    },
    { kcal: 0, protein: 0 },
  );

  return (
    <form onSubmit={handleLog}>
      {result.demo && (
        <p className="dm-alert" role="status" style={{ marginBottom: 16 }}>
          <strong>Demo mode:</strong> example suggestions from {result.restaurant}, not a real
          analysis of your photo.
        </p>
      )}

      {items.length === 0 ? (
        <p className="dm-empty">
          {saving || result.matches.length > 0
            ? "No items left to log."
            : "We couldn't match your photo to any menu items."}
        </p>
      ) : (
        <ul className="dm-results" aria-label="Suggested items">
          {items.map((item) => (
            <li key={item.id}>
              <div className="dm-selected">
                <div>
                  <p className="dm-result-name">{item.name}</p>
                  <p className="dm-result-meta">
                    {item.restaurant} · {formatNumber(item.kcal)} kcal per serving
                    {!result.demo && ` · ${CONFIDENCE_LABELS[item.confidence]}`}
                  </p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    className="dm-input"
                    style={{ width: 80 }}
                    type="number"
                    inputMode="decimal"
                    min="0.25"
                    max="20"
                    step="0.25"
                    value={item.quantity}
                    onChange={(e) => updateQuantity(item.id, e.target.value)}
                    aria-label={`Servings of ${item.name}`}
                    aria-invalid={!isValid(item)}
                  />
                  <button
                    type="button"
                    className="dm-btn dm-btn-secondary dm-btn-sm"
                    onClick={() => removeItem(item.id)}
                    disabled={saving}
                    aria-label={`Remove ${item.name}`}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {result.unmatched.length > 0 && (
        <p className="dm-hint" style={{ marginTop: 12 }}>
          We saw {result.unmatched.join(", ")} but couldn't find a match on the menu. You can add it with
          the search instead.
        </p>
      )}

      {items.length > 0 && (
        <>
          <div className="dm-fields-3" style={{ marginTop: 16 }}>
            <div className="dm-field">
              <label className="dm-label" htmlFor="dm-photo-type">
                Meal
              </label>
              <select
                id="dm-photo-type"
                className="dm-select"
                value={mealType}
                onChange={(e) => setMealType(e.target.value)}
              >
                {MEAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {capitalize(type)}
                  </option>
                ))}
              </select>
            </div>
            <div className="dm-field">
              <label className="dm-label" htmlFor="dm-photo-date">
                Date
              </label>
              <input
                id="dm-photo-date"
                className="dm-input"
                type="date"
                max={localDateString()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>
          </div>

          <p className="dm-preview" aria-live="polite">
            {allValid ? (
              <>
                <strong>{formatNumber(totals.kcal)} kcal</strong> · {formatNumber(totals.protein)} g protein in
                total
              </>
            ) : (
              <span className="dm-hint">Enter between 0.25 and 20 servings per item.</span>
            )}
          </p>
        </>
      )}

      {error && (
        <p className="dm-alert dm-alert-error" role="alert" style={{ marginTop: 16 }}>
          {error}
        </p>
      )}

      <div className="dm-modal-actions">
        <button type="button" className="dm-btn dm-btn-secondary" onClick={onStartOver} disabled={saving}>
          Try another photo
        </button>
        <button type="button" className="dm-btn dm-btn-secondary" onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="dm-btn dm-btn-primary" disabled={!allValid || saving}>
          {saving ? "Logging…" : `Log ${items.length} ${items.length === 1 ? "item" : "items"}`}
        </button>
      </div>
    </form>
  );
}

export default function PhotoLogDialog({ onClose, onLogged }) {
  const [result, setResult] = useState(null);
  
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="dm-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dm-modal" role="dialog" aria-modal="true" aria-labelledby="dm-photo-title">
        <div className="dm-modal-head">
          <div>
            <p className="dm-eyebrow">Log from a photo</p>
            <h2 id="dm-photo-title" className="dm-card-title">
              {result ? "Confirm what you ate" : "Snap your meal"}
            </h2>
          </div>
          <button type="button" className="dm-modal-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        {result ? (
          <ReviewStep
            result={result}
            onStartOver={() => setResult(null)}
            onClose={onClose}
            onLogged={onLogged}
          />
        ) : (
          <UploadStep onClose={onClose} onResult={setResult} />
        )}
      </div>
    </div>
  );
}
