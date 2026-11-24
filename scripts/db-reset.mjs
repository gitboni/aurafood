// Borra la base SQLite local para que se vuelva a crear (con datos demo)
// en el próximo arranque. Los archivos subidos (data/storage) se conservan.
import fs from "node:fs";
import path from "node:path";

const file = path.resolve(process.env.LOCAL_DB_PATH || path.join(process.cwd(), "data", "aurafood.db"));
if (!process.argv.includes("--yes")) {
  console.log(`Esto borrará ${file} y todos sus datos.\nVuelve a ejecutar con:  npm run db:reset -- --yes`);
  process.exit(1);
}
for (const f of [file, `${file}-wal`, `${file}-shm`]) {
  if (fs.existsSync(f)) { fs.rmSync(f); console.log("borrado", f); }
}
const creds = path.join(path.dirname(file), "CREDENCIALES.txt");
if (fs.existsSync(creds)) fs.rmSync(creds);
console.log("Listo. Arranca la app (npm run dev) para crear una base nueva.");
