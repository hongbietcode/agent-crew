import { useState } from "react";
import { defaultPreferences, fontFamilies, isReaderPreferences, lineSpacings, typefaces, type ReaderPreferences } from "../../viewer/reader-preferences";
import { Dialog } from "./Dialog";

const preferenceKey = "doc-vault-reading";
export function useReaderPreferences() {
  const [preferences, setPreferences] = useState(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
      if (isReaderPreferences(stored)) return stored;
    } catch { /* Preferences still work in memory. */ }
    return defaultPreferences;
  });

  function save(next: ReaderPreferences) {
    setPreferences(next);
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  return [preferences, save] as const;
}

export function ReaderSettings({ value, onChange, onClose }: {
  value: ReaderPreferences;
  onChange: (next: ReaderPreferences) => void;
  onClose: () => void;
}) {
  return <Dialog title="Reading settings" onClose={onClose}>
    <div className="reader-options">
      <fieldset className="font-picker"><legend className="field-label">Typeface</legend>
        <div>{(Object.keys(typefaces) as ReaderPreferences["font"][]).map(font =>
          <label className="font-choice" key={font}>
            <input type="radio" name="typeface" value={font} checked={value.font === font} onChange={() => onChange({ ...value, font })} />
            <span aria-hidden="true" style={{ fontFamily: fontFamilies[font] }}>Aa</span>{typefaces[font]}
          </label>)}</div>
      </fieldset>
      <label className="field"><span className="field-label">Text size <output>{value.size} px</output></span>
        <input type="range" min={14} max={32} step={1} value={value.size} onChange={event => onChange({ ...value, size: event.target.valueAsNumber })} />
      </label>
      <label className="field"><span className="field-label">Line spacing</span>
        <select className="input" value={value.spacing} onChange={event => onChange({ ...value, spacing: event.target.value as ReaderPreferences["spacing"] })}>
          <option value="compact">Compact</option><option value="standard">Standard</option><option value="relaxed">Relaxed</option>
        </select>
      </label>
      <div className="type-proof"><p className="type-sample" style={{ fontFamily: fontFamilies[value.font], fontSize: value.size, lineHeight: lineSpacings[value.spacing] }}>A page should feel as comfortable as the book in your hands.</p></div>
    </div>
    <div className="dialog-actions"><button className="btn-link" type="button" onClick={() => onChange(defaultPreferences)}>Reset</button><button className="btn-primary" type="button" onClick={onClose}>Done</button></div>
  </Dialog>;
}
