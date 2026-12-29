export function csv(rows: Record<string, string | number | boolean | null>[]) {
  const fields = Object.keys(rows[0]!);
  const body = rows.map(row => fields.map(field => {
    const value = String(row[field] ?? '');
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(','));
  return [fields.join(','), ...body, ''].join('\n');
}
