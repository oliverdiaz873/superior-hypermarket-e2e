/**
 * E9.2 — Provisionamiento aislado de usuarios de prueba E2E.
 *
 * Ejecutado por global-setup.ts inmediatamente después de `clear:seed`.
 * El seed de producción ya NO crea usuarios; este script repone los tres
 * usuarios fixture que los setups de Playwright necesitan para autenticarse.
 *
 * SEGURIDAD — este script es exclusivamente para el MongoDB efímero del
 * entorno E2E. La contraseña "123456" es una credencial débil de test que
 * NUNCA debe existir fuera de este contexto. Por eso se imponen guardas
 * duras antes de abrir cualquier conexión:
 *
 *   1. Solo se aceptan hosts locales: 127.0.0.1, localhost o ::1.
 *   2. El nombre de la base de datos debe ser exactamente "hypermarket_e2e".
 *   3. Se rechaza cualquier URI mongodb+srv:// y cualquier host remoto.
 *   4. No existe variable de entorno que relaje estas restricciones.
 *
 * Uso:
 *   MONGODB_URI=mongodb://127.0.0.1:27017/hypermarket_e2e \
 *   E2E_BACKEND_DIR=/path/to/superior-hypermarket-api \
 *   node helpers/seed-e2e-users.cjs
 *
 * `mongodb` y `bcryptjs` se resuelven desde las dependencias del backend
 * (createRequire sobre su package.json): no se instalan paquetes nuevos.
 */

"use strict";

const path = require("path");
const { createRequire } = require("module");

const E2E_DB_NAME = "hypermarket_e2e";
const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

// Contraseña deliberadamente débil: solo válida contra el mongo:7 efímero.
// Nunca usar estas credenciales contra ningún entorno real.
const E2E_PASSWORD = "123456";

const E2E_USERS = [
  { name: "Oliver Diaz", email: "oliver@email.com", role: "admin" },
  { name: "Maria Garcia", email: "maria@email.com", role: "customer" },
  { name: "Carlos Lopez", email: "carlos@email.com", role: "customer" },
];

function fail(message) {
  console.error(`[seed-e2e-users] ERROR: ${message}`);
  process.exit(1);
}

function validateUri(rawUri) {
  if (!rawUri || typeof rawUri !== "string") {
    fail("MONGODB_URI no está definida.");
  }
  if (rawUri.startsWith("mongodb+srv://")) {
    fail("mongodb+srv:// está prohibido: solo se permite MongoDB local efímero.");
  }
  if (!rawUri.startsWith("mongodb://")) {
    fail(`Esquema de URI no soportado (se esperaba mongodb://): ${rawUri.split(":")[0]}://`);
  }

  let url;
  try {
    url = new URL(rawUri);
  } catch {
    fail("MONGODB_URI no es una URI válida.");
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    fail(`Host no permitido: "${host}". Solo 127.0.0.1, localhost o ::1.`);
  }

  const dbName = url.pathname.replace(/^\/+/, "").split("/")[0];
  if (dbName !== E2E_DB_NAME) {
    fail(`Base de datos no permitida: "${dbName}". Debe ser exactamente "${E2E_DB_NAME}".`);
  }

  return { url, dbName };
}

async function main() {
  const { url, dbName } = validateUri(process.env.MONGODB_URI);
  const backendDir = process.env.E2E_BACKEND_DIR;
  if (!backendDir) {
    fail("E2E_BACKEND_DIR no está definida (directorio del repo backend).");
  }

  const backendRequire = createRequire(path.join(backendDir, "package.json"));
  const { MongoClient } = backendRequire("mongodb");
  const bcrypt = backendRequire("bcryptjs");

  const client = new MongoClient(url.toString());
  try {
    await client.connect();
    await client.db("admin").command({ ping: 1 });
    const users = client.db(dbName).collection("users");

    for (const fixture of E2E_USERS) {
      const email = fixture.email.toLowerCase();
      const existing = await users.findOne({ email });

      if (existing) {
        const compatible =
          existing.role === fixture.role &&
          existing.status === "active" &&
          typeof existing.password === "string" &&
          bcrypt.compareSync(E2E_PASSWORD, existing.password);
        if (!compatible) {
          fail(
            `El usuario E2E "${email}" ya existe con datos incompatibles ` +
              `(role=${existing.role}, status=${existing.status}). Abortando para no sobrescribir.`,
          );
        }
        console.log(`[seed-e2e-users] ${email}: ya existe y es compatible — omitido`);
        continue;
      }

      const now = new Date();
      await users.insertOne({
        name: fixture.name,
        email,
        password: bcrypt.hashSync(E2E_PASSWORD, 10),
        role: fixture.role,
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      console.log(`[seed-e2e-users] ${email}: creado (role=${fixture.role})`);
    }

    console.log("[seed-e2e-users] OK — usuarios E2E provisionados");
  } finally {
    await client.close();
  }
}

main().catch((err) => fail(err && err.message ? err.message : String(err)));
