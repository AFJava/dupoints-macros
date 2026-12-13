// (Written with help from Claude, an LLM.)
// "Try the demo": the server resets the shared demo account and hands back a session.

import { supabase } from "./supabaseClient.js";
import { API_URL } from "./api.js";

const DEMO_FLAG = "dukemeals-demo";

// Remembers in this browser that the current session is the demo account (for the banner).
function setDemoFlag(on) {
  try {
    if (on) localStorage.setItem(DEMO_FLAG, "1");
    else localStorage.removeItem(DEMO_FLAG);
  } catch {
    // Storage can be blocked; the banner just won't show.
  }
}

export function isDemoSession() {
  try {
    return localStorage.getItem(DEMO_FLAG) === "1";
  } catch {
    return false;
  }
}

export function clearDemoFlag() {
  setDemoFlag(false);
}

export async function startDemo() {
  const response = await fetch(`${API_URL}/api/demo/start`, { method: "POST" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Couldn't start the demo.");

  setDemoFlag(true);
  const { error } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  if (error) {
    setDemoFlag(false);
    throw new Error(error.message);
  }
  // The auth listener in App swaps the login screen for the dashboard.
}
