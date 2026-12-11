// Parser del HTML de cosecha.frutoslaaguada.cl
//
// La pagina es salida de PHP con forma fija: filas <tr> con exactamente cinco
// <td> (semana, fecha, cajas, especie, kilos) y una fila final con colspan que
// trae el total. No usamos un parser de HTML generico a proposito: cheerio
// arrastra css-what, que suma 4 vulnerabilidades moderadas sin fix aguas
// arriba, y aca no hace falta soportar HTML arbitrario.

const NOT_FOUND = 'No se encontraron resultados con el RUT ingresado.';

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü',
};

const decodeEntities = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-zA-Z]+);/g, (whole, name) => ENTITIES[name] ?? whole);

const textOf = (html) =>
  decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// "13/02/2026" -> "2026-02-13"
export const toIso = (ddmmyyyy) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ddmmyyyy);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

export function parseCosecha(html, rutdv) {
  const headingMatch = /<h5[^>]*>([\s\S]*?)<\/h5>/i.exec(html);
  const heading = headingMatch ? textOf(headingMatch[1]) : '';
  if (!heading || heading.startsWith(NOT_FOUND)) return null;

  const rows = [];
  for (const [, inner] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...inner.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => textOf(m[1]));
    if (cells.length < 5) continue; // la fila de "Total Kilos" trae solo dos

    const date = cells[1];
    const iso = toIso(date);
    const kilos = parseFloat(cells[4]);
    if (!iso || Number.isNaN(kilos)) continue;

    rows.push({
      week: parseInt(cells[0], 10) || null,
      date,
      iso,
      boxes: parseInt(cells[2], 10) || 0,
      species: cells[3],
      kilos,
    });
  }

  return {
    rutdv,
    name: heading.split(':')[0].trim(),
    rows,
    total: Math.round(rows.reduce((sum, r) => sum + r.kilos, 0) * 100) / 100,
  };
}
