// Parser JSONC mínimo, partilhado pelos plugins que leem configs com
// comentários. Sem dependências externas e sem I/O.
export function stripJsonc(text) {
  const kept = [];
  for (const line of String(text ?? "").split("\n")) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;

    let stripped = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inString) {
        stripped += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
        stripped += ch;
      } else if (ch === "/" && line[i + 1] === "/") {
        break;
      } else {
        stripped += ch;
      }
    }
    kept.push(stripped);
  }
  return kept.join("\n");
}

export function parseJson(text) {
  return JSON.parse(stripJsonc(text));
}
