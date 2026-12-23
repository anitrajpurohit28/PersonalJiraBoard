"use client";

export type JiraUploadedFile = { id: string; filename: string; size: number };

export function JiraUploadedFiles({ taskId, files, busy, error, onRemove }: {
  taskId: number;
  files: JiraUploadedFile[];
  busy: boolean;
  error: string;
  onRemove: (id: string) => void;
}) {
  if (!files.length) return null;
  return <details className="jira-upload-section">
    <summary>Jira files ({files.length})</summary>
    {files.map((file) => <div className="attachment-entry" key={file.id}>
      <a href={`/api/tasks/${taskId}/attachments/${encodeURIComponent(file.id)}`} target="_blank" rel="noreferrer">{file.filename}</a>
      <button type="button" className="danger" disabled={busy} onClick={() => {
        if (window.confirm(`Delete the attachment “${file.filename}” from Jira?`)) onRemove(String(file.id));
      }}>Remove</button>
    </div>)}
    {error ? <p className="notice error" role="alert">{error}</p> : null}
  </details>;
}
