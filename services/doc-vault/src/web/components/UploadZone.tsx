import { useId, useRef, useState } from "react";
import { type Artifact, type Version, uploadFile } from "../api";
import { ACCEPTED, validateFile } from "../format";
import { Icon } from "./Icon";
import { ErrorNote } from "./Layout";

/** One file per upload; versions keep the same picker and progress behavior. */
export function UploadZone({ path, label, withNote, onBusyChange, onUploaded }: {
  path: string;
  label: string;
  withNote?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onUploaded: (result: { artifact: Artifact; version: Version }) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const dragDepth = useRef(0);
  const fieldId = useId();
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [filename, setFilename] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");

  async function send(files: FileList | null) {
    if (uploading.current) return;
    const file = files?.[0];
    if (!file) return;
    const problem = files && files.length > 1 ? "Choose one file at a time. Each upload has its own version history." : validateFile(file);
    if (problem) {
      setError(problem);
      if (input.current) input.current.value = "";
      return;
    }
    uploading.current = true;
    onBusyChange?.(true);
    setError(null);
    setProgress(0);
    setFilename(file.name);
    try {
      const result = await uploadFile(path, file, { note: note.trim() || undefined }, setProgress);
      setNote("");
      onUploaded(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed. Please try again.");
    } finally {
      uploading.current = false;
      onBusyChange?.(false);
      setProgress(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className={`upload-block${withNote ? " upload-compact" : ""}`}>
      {withNote && <div className="field"><label className="field-label" htmlFor={`${fieldId}-note`}>Version note <span>(optional)</span></label><input id={`${fieldId}-note`} className="input" placeholder="What changed?" aria-label="Version note" value={note} disabled={progress !== null} onChange={(event) => setNote(event.target.value)} /></div>}
      <label
        data-testid="upload-zone"
        htmlFor={fieldId}
        className={`upload-zone${dragging ? " is-dragging" : ""}${progress !== null ? " is-uploading" : ""}`}
        onDragEnter={(event) => { event.preventDefault(); dragDepth.current += 1; if (!uploading.current) setDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = uploading.current ? "none" : "copy"; }}
        onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
        onDrop={(event) => { event.preventDefault(); dragDepth.current = 0; setDragging(false); void send(event.dataTransfer.files); }}
      >
        <input ref={input} id={fieldId} type="file" className="upload-input" accept={ACCEPTED.join(",")} aria-label={label} aria-describedby={`${fieldId}-hint${error ? ` ${fieldId}-error` : ""}`} disabled={progress !== null} onChange={(event) => void send(event.target.files)} />
        <span className="upload-symbol"><Icon name="upload" /></span>
        {progress === null ? <>
          <span className="upload-copy"><span className="upload-title">{dragging ? "Drop to upload" : label}</span><span id={`${fieldId}-hint`} className="upload-hint">Drop a file here, or browse to choose.<br />EPUB, PDF, HTML, MD, TXT & images<span className="upload-limit">Up to 100 MB</span></span></span>
          <span className="btn-primary" aria-hidden="true">{withNote ? "Choose version" : "Browse files"}<Icon name="plus" /></span>
        </> : <span className="upload-progress" role="status" aria-live="polite"><span className="upload-progress-header"><span>{progress === 1 ? "Finishing up…" : "Uploading your file…"}</span><span>{Math.round(progress * 100)}%</span></span><span className="upload-selected">{filename}</span><progress aria-label="Upload progress" value={progress} max={1} /><span id={`${fieldId}-hint`} className="upload-hint">{progress === 1 ? "Saving the file and its version history." : "Keep this page open while your file uploads."}</span></span>}
      </label>
      {error && <div id={`${fieldId}-error`} className="upload-error"><ErrorNote error={error} /></div>}
    </div>
  );
}
