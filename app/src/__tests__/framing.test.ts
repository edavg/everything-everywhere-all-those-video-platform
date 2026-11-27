import { CENTERED, clampFraming, describeFraming, frameRect, moveBy, zoomTo } from '../framing';

test('centrado reproduce el recorte y el encaje de siempre', () => {
  // 16:9 recortado: cubre el alto y sobra a los costados.
  const cover = frameRect(1920, 1080, 'cover', CENTERED, 512);
  expect(cover.width).toBeCloseTo((1920 / 1080) * 512);
  expect(cover.height).toBeCloseTo(512);
  expect(cover.left).toBeCloseTo(-((1920 / 1080) * 512 - 512) / 2);
  expect(cover.top).toBeCloseTo(0);
  // 16:9 entero: entra el ancho y queda espacio arriba y abajo.
  const contain = frameRect(1920, 1080, 'contain', CENTERED, 512);
  expect(contain.width).toBe(512);
  expect(contain.left).toBe(0);
  expect(contain.top).toBeCloseTo((512 - 288) / 2);
});

test('recortado no deja huecos al mover la imagen', () => {
  const f = clampFraming({ zoom: 1, offsetX: 5, offsetY: 5 }, 1920, 1080, 'cover');
  expect(f.offsetY).toBe(0); // el alto entra justo: no se puede mover en vertical
  const r = frameRect(1920, 1080, 'cover', f, 512);
  expect(r.left).toBeCloseTo(0); // tope: el borde izquierdo de la imagen toca el del cuadrado
  expect(r.left + r.width).toBeGreaterThanOrEqual(512);
});

test('el zoom se limita y permite mover en los dos ejes', () => {
  const f = clampFraming({ zoom: 10, offsetX: -5, offsetY: -5 }, 1000, 1000, 'cover');
  expect(f.zoom).toBe(4);
  const r = frameRect(1000, 1000, 'cover', f, 100);
  expect(r.left + r.width).toBeCloseTo(100);
  expect(r.top + r.height).toBeCloseTo(100);
  expect(clampFraming({ zoom: 0.2, offsetX: 0, offsetY: 0 }, 1000, 1000, 'cover').zoom).toBe(1);
});

test('entera no deja que la imagen se salga del cuadrado', () => {
  const f = clampFraming({ zoom: 1, offsetX: 1, offsetY: 0 }, 1080, 1920, 'contain');
  const r = frameRect(1080, 1920, 'contain', f, 512);
  expect(r.left + r.width).toBeCloseTo(512);
});

test('valores inválidos vuelven al centro y se describen para lectores de pantalla', () => {
  expect(clampFraming({ zoom: NaN, offsetX: NaN, offsetY: Infinity }, 100, 100, 'cover')).toEqual(CENTERED);
  expect(describeFraming(CENTERED)).toBe('Zoom 100 %, centrada');
  expect(describeFraming({ zoom: 1.5, offsetX: -0.1, offsetY: 0.2 })).toBe('Zoom 150 %, movida a la izquierda y movida hacia abajo');
});

test('el zoom mantiene el punto del centro y mover respeta los bordes', () => {
  const moved = { zoom: 2, offsetX: 0.2, offsetY: 0 };
  const zoomed = zoomTo(moved, 3, 1000, 1000, 'cover');
  expect(zoomed.zoom).toBe(3);
  expect(zoomed.offsetX).toBeCloseTo(0.3);
  expect(zoomTo(moved, 1, 1000, 1000, 'cover')).toEqual(CENTERED);
  expect(moveBy(CENTERED, 0.5, 0, 1000, 1000, 'cover')).toEqual(CENTERED);
  expect(moveBy({ zoom: 2, offsetX: 0, offsetY: 0 }, 0.1, -0.1, 1000, 1000, 'cover')).toEqual({ zoom: 2, offsetX: 0.1, offsetY: -0.1 });
});
