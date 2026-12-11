import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCosecha, toIso } from './parse.js';

const fixture = (rutdv) => readFileSync(new URL(`./fixtures/${rutdv}.html`, import.meta.url), 'utf8');

test('extrae nombre, filas y total de un RUT con cosecha', () => {
  const data = parseCosecha(fixture('11429466-7'), '11429466-7');
  assert.equal(data.name, 'OSCAR MILLAHUENQUE');
  assert.equal(data.rows.length, 5);
  assert.equal(data.total, 273.97);
  assert.deepEqual(data.rows[0], {
    week: 7,
    date: '13/02/2026',
    iso: '2026-02-13',
    boxes: 16,
    species: 'CARGO',
    kilos: 58.4,
  });
});

test('el total coincide con el que imprime el sitio', () => {
  const html = fixture('11594901-2');
  const data = parseCosecha(html, '11594901-2');
  const impreso = parseFloat(/Total Kilos:\s*<\/td><td[^>]*>([\d.]+)/.exec(html)[1]);
  assert.equal(data.total, impreso);
  assert.equal(data.rows.length, 15);
});

test('devuelve null cuando el RUT no tiene resultados', () => {
  assert.equal(parseCosecha(fixture('10594465-9'), '10594465-9'), null);
  assert.equal(parseCosecha(fixture('11707665-2'), '11707665-2'), null);
});

test('devuelve null con HTML vacio o basura', () => {
  assert.equal(parseCosecha('', '1-9'), null);
  assert.equal(parseCosecha('<html><body>nada</body></html>', '1-9'), null);
});

test('ignora la fila de Total Kilos, que trae menos celdas', () => {
  const data = parseCosecha(fixture('11429466-7'), '11429466-7');
  assert.ok(data.rows.every((r) => r.iso && !Number.isNaN(r.kilos)));
  assert.ok(!data.rows.some((r) => r.species.includes('Total')));
});

test('decodifica acentos venga el nombre como entidad o como UTF-8', () => {
  const base = fixture('11429466-7');
  for (const variante of ['JOS&Eacute; MU&Ntilde;OZ', 'JOSÉ MUÑOZ', 'JOS&#201; MU&#xD1;OZ']) {
    const data = parseCosecha(base.replace('OSCAR MILLAHUENQUE', variante), '1-9');
    assert.equal(data.name, 'JOSÉ MUÑOZ');
  }
});

test('salta filas con kilos o fecha invalidos en vez de romperse', () => {
  const base = fixture('11429466-7');
  assert.equal(parseCosecha(base.replace('>58.40<', '><'), '1-9').rows.length, 4);
  assert.equal(parseCosecha(base.replace('13/02/2026', '2026-02-13'), '1-9').rows.length, 4);
});

test('lee el texto de celdas con tags dentro', () => {
  const html = fixture('11429466-7').replace('>CARGO<', '><b>CARGO</b><');
  assert.equal(parseCosecha(html, '1-9').rows[0].species, 'CARGO');
});

test('toIso convierte DD/MM/YYYY y rechaza el resto', () => {
  assert.equal(toIso('13/02/2026'), '2026-02-13');
  assert.equal(toIso('2026-02-13'), null);
  assert.equal(toIso(''), null);
});
