// File references are ordinary file URLs in the Jira description. No file bytes are uploaded.
export function localFileUrl(value) {
  let raw = String(value || '').trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) raw = raw.slice(1,-1);
  if (!raw || /[\x00-\x1f]/.test(raw)) throw new Error('Enter an absolute file path or file:// URL.');
  if (/^[a-z]:[\\/]/i.test(raw)) raw = 'file:///' + raw.replace(/\\/g,'/').split('/').map((part,index) => index ? encodeURIComponent(part) : part).join('/');
  else if (raw.startsWith('/') && !raw.startsWith('//')) raw = 'file://' + raw.split('/').map(encodeURIComponent).join('/');
  const url = new URL(raw);
  if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost') || url.username || url.password || url.port || url.search || url.hash || /%00|%2f|%5c/i.test(url.pathname)) throw new Error('Use a local file path on this computer. Network paths are not supported.');
  url.hostname = '';
  const decoded = decodeURIComponent(url.pathname);
  if (!decoded.startsWith('/') || /[\x00-\x1f]/.test(decoded) || (/^\/[a-z]:/i.test(decoded) && (!/^\/[a-z]:\//i.test(decoded) || decoded.slice(3).includes(':')))) throw new Error('Choose a file, using its full local path.');
  return url.href;
}
export function fileReferenceName(value) {
  try { return decodeURIComponent(new URL(localFileUrl(value)).pathname.replace(/\/+$/,'').split('/').at(-1)) || '/'; } catch { return 'Local file'; }
}
export function standaloneFileReference(line) {
  const value = String(line).trim();
  if (!/^file:\/\//i.test(value)) return null;
  try { return localFileUrl(value); } catch { return null; }
}

// Preserve the spacing in the note copied to Apple Reminders.
export function descriptionWithoutFiles(value) {
  const text = String(value || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const references = lines.map(standaloneFileReference);
  if (!references.some(Boolean)) return text;
  let end = lines.length;
  while (end > 0 && references[end - 1]) end--;
  const body = lines.slice(0, end).filter((_, index) => !references[index]).join('\n');
  return end < lines.length && body.endsWith('\n') ? body.slice(0, -1) : body;
}

export function localFileTextParts(value) {
  const text=String(value || ''),parts=[];let offset=0;
  for(const match of text.matchAll(/\bfile:\/\/[^\s<>"`]+/gi)) {
    let url;try{url=localFileUrl(match[0]);}catch{continue;}
    if(match.index>offset)parts.push({text:text.slice(offset,match.index)});
    parts.push({text:match[0],fileUrl:url});offset=match.index+match[0].length;
  }
  if(offset<text.length)parts.push({text:text.slice(offset)});return parts;
}
