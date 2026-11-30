// (Written with help from Claude, an LLM.)
// Two-step delete button: the first click asks "Delete?", the second click deletes.
// Resets on its own after a few seconds so a stray click can't delete anything.

import { useEffect, useState } from "react";
import { IconTrash } from "./Icons.jsx";

const CONFIRM_TIMEOUT_MS = 4000;

export default function DeleteMealButton({ meal, busy, onDelete }) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  function handleClick() {
    if (confirming) {
      setConfirming(false);
      onDelete(meal);
    } else {
      setConfirming(true);
    }
  }

  return (
    <button
      type="button"
      className={`dm-btn dm-btn-sm ${confirming ? "dm-btn-danger" : "dm-btn-secondary dm-btn-icon"}`}
      onClick={handleClick}
      onBlur={() => setConfirming(false)}
      disabled={busy}
      aria-label={confirming ? `Confirm deleting ${meal.name}` : `Delete ${meal.name}`}
      title={confirming ? undefined : "Delete"}
    >
      {busy ? "Deleting…" : confirming ? "Delete?" : <IconTrash size={15} />}
    </button>
  );
}
