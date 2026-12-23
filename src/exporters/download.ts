// Getting an export out of the browser and onto disk. Small on
// purpose: a temporary anchor, a blob URL, and cleanup after itself.

function save(filename: string, blob: Blob): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('download helpers need a browser document');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next tick: revoking synchronously can cancel the
  // download in some browsers before it has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Download a blob under `filename`. */
export function downloadBlob(filename: string, blob: Blob): void {
  save(filename, blob);
}

/**
 * Download text under `filename` — a shader, a Blender script, JSON.
 * Mime defaults to plain text; pass e.g. 'application/json' or
 * 'text/x-python' when the receiving tool cares.
 */
export function downloadText(
  filename: string,
  text: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  save(filename, new Blob([text], { type: mimeType }));
}

/** Download a value as pretty-printed JSON. */
export function downloadJSON(filename: string, value: unknown): void {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  downloadText(filename, text, 'application/json;charset=utf-8');
}
