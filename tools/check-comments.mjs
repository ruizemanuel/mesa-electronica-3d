/**
 * Sale con 0 si en src/ y tools/ solo cambiaron comentarios o tipos, con 1 si cambió el código
 * y con 2 si no pudo comprobarlo.
 *
 *   pnpm check:comments [ref]     # HEAD por defecto
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseAst, transformWithOxc } from "vite";

const DIRS = ["src", "tools"];
const POSITION = new Set(["start", "end", "range", "loc"]);

process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: "pipe" });
const list = (...args) => git(...args).split("\0").filter(Boolean);

async function ast(path, code) {
  // Sin onlyRemoveTypeImports, Oxc borra los imports sin usar y un cambio en ellos pasaría por igual.
  const out = await transformWithOxc(code, path, { typescript: { onlyRemoveTypeImports: true } });
  return JSON.stringify(parseAst(out.code), (key, value) => (POSITION.has(key) ? undefined : typeof value === "bigint" ? `${value}n` : value));
}

function current(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

async function main(ref) {
  let sha;
  try {
    sha = git("rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`).trim();
  } catch {
    throw new Error(`No existe la referencia «${ref}» en git.`);
  }
  const before = new Set(list("ls-tree", "-r", "-z", "--name-only", sha, "--", ...DIRS));
  const paths = [
    ...new Set([
      ...list("diff", "--name-only", "--no-renames", "-z", sha, "--", ...DIRS),
      ...list("ls-files", "--others", "--exclude-standard", "-z", "--", ...DIRS),
    ]),
  ]
    .filter((p) => /\.(ts|mjs|js)$/.test(p))
    .sort();

  const different = [];
  for (const path of paths) {
    try {
      const now = current(path);
      if (!before.has(path)) different.push(`${path} (nuevo)`);
      else if (now === null) different.push(`${path} (borrado)`);
      else if ((await ast(path, git("cat-file", "blob", `${sha}:${path}`))) !== (await ast(path, now))) different.push(path);
    } catch (e) {
      throw new Error(`No se pudo comparar ${path}: ${e.message}`);
    }
  }

  if (different.length) {
    console.log(`Cambió el código contra ${ref}:\n${different.map((d) => `  ${d}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log(`Sin cambios de código contra ${ref} (archivos revisados: ${paths.length}).`);
  }
}

await main(process.argv[2] ?? "HEAD").catch((e) => {
  console.error(e.message);
  process.exitCode = 2;
});
