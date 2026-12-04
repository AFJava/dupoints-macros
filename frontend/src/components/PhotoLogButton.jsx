// This button is a cmaera icon and is where users can click to log their meal via photo

// Camera icon, sourced from the Feather icon set, MIT license
function CameraIcon({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

export default function PhotoLogButton({
  onClick,
  className = "dm-btn dm-btn-secondary",
  style,
  children = "Log with photo",
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      style={{ display: "inline-flex", alignItems: "center", gap: 8, ...style }}
    >
      <CameraIcon />
      {children}
    </button>
  );
}
