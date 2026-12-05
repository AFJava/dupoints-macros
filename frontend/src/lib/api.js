// (Written with help from Claude, an LLM.)
// Shared helpers for calling our Express API.

import { supabase } from "./supabaseClient.js";

// Empty in production, so calls go to /api on the same Vercel domain.
// Locally, set VITE_API_URL=http://localhost:3001 in frontend/.env.
export const API_URL = import.meta.env.VITE_API_URL ?? "";

export async function authFetch(path, options = {}) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("You must be logged in.");

  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${session.access_token}`);

  if (options.body instanceof FormData) {
    // Let the browser set the upload header and its boundary.
    headers.delete("Content-Type");
  } else if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });
}

// GET a JSON endpoint and throw the API's error message if it fails.
export async function getJson(path) {
  const response = await authFetch(path);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

// Today's date as YYYY-MM-DD in the user's own time zone.
// (toISOString() would use UTC, which is already "tomorrow" late at night in Durham.)
export function localDateString(date = new Date()) {
  return date.toLocaleDateString("en-CA");
}

// "2026-11-25" shifted by n days, still as a local YYYY-MM-DD string.
export function shiftDays(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  return localDateString(new Date(year, month - 1, day + days));
}

// Every menu item, fetched once per page load and kept for later searches.
// A failed load isn't cached, so the next call tries again.
let itemsPromise = null;
export function loadItems() {
  if (!itemsPromise) {
    itemsPromise = getJson("/api/items/all").catch((err) => {
      itemsPromise = null;
      throw err;
    });
  }
  return itemsPromise;
}
