import path from "node:path";

const BY_EXT: Record<string, string> = {
  ts: "typescript", tsx: "tsx", mts: "typescript", cts: "typescript", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", md: "markdown", mdx: "markdown", html: "html", htm: "html", css: "css", scss: "scss", less: "less",
  py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", cs: "csharp", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp",
  rb: "ruby", php: "php", swift: "swift", sh: "shell", bash: "shell", zsh: "shell", ps1: "powershell", bat: "batch", cmd: "batch",
  yml: "yaml", yaml: "yaml", toml: "toml", ini: "ini", xml: "xml", sql: "sql", vue: "vue", svelte: "svelte", txt: "text", log: "text",
  csv: "csv", lock: "text", env: "dotenv", gitignore: "ignore", dockerfile: "dockerfile",
};

export function languageFor(file: string): string {
  const base = path.win32.basename(file).toLowerCase();
  if (base === "dockerfile") return "dockerfile";
  if (base === "makefile") return "makefile";
  const ext = path.win32.extname(base).slice(1);
  if (!ext) return base.startsWith(".") ? BY_EXT[base.slice(1)] ?? "text" : "text";
  return BY_EXT[ext] ?? "text";
}
