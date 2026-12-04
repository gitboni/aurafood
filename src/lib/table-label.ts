// Nombre de mesa para mostrar. Las mesas pueden llamarse "5" (escrito por
// el cliente) o "Mesa 5" (creadas en Panel → Mesas): así nunca sale
// "Mesa Mesa 5".

/** "5" → "Mesa 5"; "Mesa 5" → "Mesa 5"; "Terraza 2" → "Mesa Terraza 2" */
export function mesaLabel(table: string): string {
  const t = table.trim();
  return /^mesa\b/i.test(t) ? t : `Mesa ${t}`;
}

/** Solo el número/nombre, sin la palabra "Mesa": "Mesa 5" → "5" */
export function mesaShort(table: string): string {
  const t = table.trim();
  return t.replace(/^mesa\s+/i, "") || t;
}
