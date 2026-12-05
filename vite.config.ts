import { defineConfig } from "vite";

// 127.0.0.1 y no "localhost": en Windows, Node resuelve localhost a ::1 y Vite escucharía solo en IPv6,
// pero el teléfono (adb reverse) y los scripts de tools/ entran por IPv4. `pnpm preview` hereda el valor.
export default defineConfig({
  server: { host: "127.0.0.1" },
});
