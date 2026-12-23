'use client';

// On/off switch for the "Throughout the Week" section (Monday, Tue–Wed,
// Weekend). Off = the section doesn't print and the menu grows to fill the
// page (see src/lib/fill-page.ts). The wording stays saved either way.
export default function WeeklySwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`weekly-switch ${on ? 'is-on' : 'is-off'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Show Throughout the Week on the menu"
        className="weekly-switch-btn"
        onClick={() => onChange(!on)}
      >
        <span className="weekly-switch-track"><span className="weekly-switch-knob" /></span>
        <span className="weekly-switch-state">{on ? 'On' : 'Off'}</span>
      </button>
      <span className="weekly-switch-text">
        {on
          ? 'This section prints at the bottom of the menu.'
          : 'This section won’t print, and the menu gets bigger to fill the page. Your wording is saved for when you turn it back on.'}
      </span>
    </div>
  );
}
