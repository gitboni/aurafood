import type { NextConfig } from "next";
import os from "node:os";

// En `npm run dev`, Next.js bloquea los scripts de desarrollo si la app se
// abre por otra dirección que no sea localhost (p. ej. http://192.168.1.50:3000
// desde una tablet). Sin esos scripts la página se ve pero no funciona: el
// login no hace nada. Permitimos las IPs de red de este mismo equipo.
// (En producción, `npm run build && npm start`, esta restricción no existe.)
const lanAddresses = Object.values(os.networkInterfaces())
  .flat()
  .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === "IPv4" && !a.internal)
  .map((a) => a.address);

const nextConfig: NextConfig = {
  allowedDevOrigins: lanAddresses,
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
    ],
  },
};

export default nextConfig;
