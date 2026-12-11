import type { Version } from "../api";
import { formatBytes, formatDate } from "../format";
import { Icon } from "./Icon";

export function VersionList({ versions, current, selected, onSelect, onDownload, onRestore, onDelete, busy = false }: {
  versions: Version[];
  current: number;
  selected: number;
  onSelect: (number: number) => void;
  onDownload: (number: number) => void;
  onRestore?: (number: number) => void;
  onDelete?: (version: Version) => void;
  busy?: boolean;
}) {
  return <section className="history-panel" aria-label="Version history">
    <div className="history-heading"><Icon name="history" /><h2>Version history</h2><span className="count">{versions.length}</span></div>
    <ol>{versions.map((version) => <li key={version.id} className={`version-item${version.number === selected ? " is-selected" : ""}`}>
      <button type="button" className="version-select" aria-current={version.number === selected ? "true" : undefined} aria-label={`View version ${version.number}${version.number === current ? ", current" : ""}`} onClick={() => onSelect(version.number)} disabled={busy}><span className="version-dot" aria-hidden="true" />Version {version.number}{version.number === current && <span className="badge badge-current">Current</span>}</button>
      <p className="version-date"><time dateTime={new Date(version.createdAt).toISOString()}>{formatDate(version.createdAt)}</time></p><p className="version-author">{formatBytes(version.size)} · {version.format.toUpperCase()}<br />{version.createdBy}</p>
      {version.note && <p className="version-note">{version.note}</p>}
      {version.number === selected && <div className="version-actions"><button type="button" className="btn-link" disabled={busy} onClick={() => onDownload(version.number)}><Icon name="download" />Download</button>{onRestore && version.number !== current && <button type="button" className="btn-link" disabled={busy} onClick={() => onRestore(version.number)}><Icon name="restore" />Restore</button>}{onDelete && versions.length > 1 && <button type="button" className="btn-link text-danger" disabled={busy} onClick={() => onDelete(version)}><Icon name="trash" />Delete</button>}</div>}
    </li>)}</ol>
  </section>;
}
