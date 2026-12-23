import path from "node:path";

export const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ]+/g, " ").trim();

// Elige el programa cuyo nombre se parece más a lo que se ha dicho.
export function bestMatch(apps, query) {
  const q = norm(query).replace(/^(?:el|la|los|las) /, "");
  const flat = q.replaceAll(" ", "");
  const score = (name) => {
    const n = norm(name);
    if (!q || /^(?:uninstall|desinstalar)\b/.test(n)) return 0;
    if (n === q || n.replaceAll(" ", "") === flat) return 5;
    if (n.startsWith(`${q} `)) return 4;
    if (` ${n} `.includes(` ${q} `)) return 3;
    if (q.length > 2 && n.includes(q)) return 2;
    return q.split(" ").some((w) => w.length > 3 && n.includes(w)) ? 1 : 0;
  };
  const ranked = apps.map((app) => ({ app, s: score(app.name) })).filter((x) => x.s)
    .sort((a, b) => b.s - a.s || a.app.name.length - b.app.name.length);
  return { match: ranked[0]?.s > 1 ? ranked[0].app : null, near: ranked.slice(0, 4).map((x) => x.app.name) };
}

const OPENABLE = new Set(("pdf txt md rtf csv doc docx odt xls xlsx ods ppt pptx odp pages numbers key epub " +
  "jpg jpeg png gif webp heic bmp tif tiff mp3 m4a wav flac ogg aac mp4 mov mkv avi webm m4v zip").split(" "));
export function isSafeToOpen(file, isFolder) {
  const ext = path.extname(file).slice(1).toLowerCase();
  // En macOS un programa es una carpeta acabada en .app (y similares).
  return isFolder ? !/^(?:app|pkg|bundle|workflow|action|prefpane|command|scptd|kext|plugin)$/.test(ext) : OPENABLE.has(ext);
}
