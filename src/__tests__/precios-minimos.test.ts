import { describe, expect, it } from 'vitest';
import {
  changedDiscountViolations, changedSeasonPriceViolations, clampRawToFloor, editedStayPriceError, datesInclusive, describeViolations, findRateViolations,
  floorRoomKey, guestPrice, longStayMultiplier, minRawForFloor, parsePriceFloors, stayFloor, stayPriceError, validatePriceFloorsInput,
  type PriceFloors,
} from '@/lib/price-floors';

// Los mínimos del hotel (con impuestos)
const FLOORS: PriceFloors = {
  '679077': { baja: 1602, media: 1750, media_alta: 2000, alta: 2000 },
  '679087': { baja: 2400, media: 2400, media_alta: 3000, alta: 3000 },
  '679091': { baja: 3200, media: 3200, media_alta: 4001, alta: 4001 },
  '679092': { baja: 4800, media: 4800, media_alta: 6000, alta: 6000 },
  '679093': { baja: 6400, media: 7601, media_alta: 8000, alta: 8800 },
};
const RANGES = [
  { season: 'media', from: '2026-10-30', to: '2026-12-16' },
  { season: 'alta', from: '2026-12-22', to: '2027-01-08' },
];

describe('precios mínimos: lectura y validación', () => {
  it('lee el valor guardado como texto u objeto y descarta lo que no vale', () => {
    expect(parsePriceFloors(JSON.stringify({ '679077': { baja: 1602 } }))).toEqual({ '679077': { baja: 1602 } });
    expect(parsePriceFloors({ '679077': { baja: -5, media: 'x', alta: 2000.4 }, '999': { baja: 100 } })).toEqual({ '679077': { alta: 2000 } });
    expect(parsePriceFloors('no es json')).toEqual({});
    expect(parsePriceFloors(null)).toEqual({});
  });

  it('al guardar acepta celdas vacías y rechaza tipos, temporadas o importes raros', () => {
    expect(validatePriceFloorsInput({ '679077': { baja: 1602, media: '' } })).toEqual({ ok: true, floors: { '679077': { baja: 1602 } } });
    expect(validatePriceFloorsInput({ '123': { baja: 1 } }).ok).toBe(false);
    expect(validatePriceFloorsInput({ '679077': { verano: 1 } }).ok).toBe(false);
    expect(validatePriceFloorsInput({ '679077': { baja: -1 } }).ok).toBe(false);
    expect(validatePriceFloorsInput({ '679077': { baja: 'mil' } }).ok).toBe(false);
    expect(validatePriceFloorsInput([]).ok).toBe(false);
  });

  it('cada habitación física usa el mínimo de su tipo', () => {
    expect(floorRoomKey('685531')).toBe('679077'); // 301
    expect(floorRoomKey('685318')).toBe('679091'); // 202
    expect(floorRoomKey('679008')).toBe('679093'); // Casa
    expect(floorRoomKey('679077')).toBe('679077');
  });
});

describe('precios mínimos: comparación con impuestos y redondeo', () => {
  it('se compara como lo ve el huésped: en pesos enteros (1,601.74 cuenta como 1,602)', () => {
    expect(guestPrice(1346)).toBe(1602);
    expect(findRateViolations(FLOORS, '679077', 1346, ['2027-05-01'], RANGES)).toEqual([]);
  });

  it('la tarifa mínima sin impuestos siempre llega al mínimo, sin pasarse más de un peso', () => {
    for (const row of Object.values(FLOORS)) {
      for (const floor of Object.values(row)) {
        const raw = minRawForFloor(floor!);
        expect(guestPrice(raw)).toBeGreaterThanOrEqual(floor!);
        expect(raw * 1.19 - floor!).toBeLessThan(1);
      }
    }
  });
});

describe('precios mínimos: tarifas por noche', () => {
  it('detecta solo las noches por debajo del mínimo de su temporada', () => {
    // $1,904 con impuestos: vale en baja (1,602) pero no en alta (2,000)
    const v = findRateViolations(FLOORS, '679077', 1600, datesInclusive('2027-01-07', '2027-01-10'), RANGES);
    expect(v.map(x => x.date)).toEqual(['2027-01-07', '2027-01-08']);
    expect(v[0]).toMatchObject({ season: 'alta', floor: 2000, price: 1904 });
  });

  it('funciona igual con el id de una habitación física', () => {
    expect(findRateViolations(FLOORS, '685533', 1000, ['2027-05-01'], RANGES)).toHaveLength(1);
  });

  it('un tipo sin mínimo no tiene restricción', () => {
    expect(findRateViolations(FLOORS, '685542', 1, ['2027-05-01'], RANGES)).toEqual([]);
  });

  it('el mensaje dice habitación, temporada, mínimo y fechas', () => {
    const v = findRateViolations(FLOORS, '679077', 1000, datesInclusive('2027-01-07', '2027-01-10'), RANGES);
    const msg = describeViolations('679077', v);
    expect(msg).toContain('Habitación Doble');
    expect(msg).toContain('temporada alta');
    expect(msg).toContain('2,000');
    expect(msg).toContain('2027-01-07');
  });

  it('la sincronización sube al mínimo solo lo que queda por debajo', () => {
    expect(clampRawToFloor(FLOORS, '679077', '2027-01-07', RANGES, 1000)).toBe(minRawForFloor(2000));
    expect(clampRawToFloor(FLOORS, '679077', '2027-01-07', RANGES, 1849)).toBe(1849);
    expect(clampRawToFloor(FLOORS, '685542', '2027-01-07', RANGES, 1)).toBe(1);
  });

  it('datesInclusive incluye ambos extremos y rechaza rangos al revés', () => {
    expect(datesInclusive('2026-12-31', '2027-01-02')).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
    expect(datesInclusive('2027-01-02', '2027-01-01')).toEqual([]);
    expect(datesInclusive('mal', '2027-01-01')).toEqual([]);
  });
});

describe('precios mínimos: al guardar tarifas en la pantalla de Precios', () => {
  const prev = { '679077': { baja: 1346, alta: 1849 }, '685531': { baja: 1345 } };

  it('una tarifa de temporada que baja del mínimo se rechaza', () => {
    const errors = changedSeasonPriceViolations({ ...prev, '679077': { baja: 1200, alta: 1849 } }, prev, FLOORS);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('temporada baja');
  });

  it('lo que no cambia no se revisa (una tarifa antigua no bloquea guardar otra)', () => {
    // 685531 baja = 1345 da $1,601 (< 1,602) pero ya estaba así guardado
    expect(changedSeasonPriceViolations({ ...prev, '679077': { baja: 1400, alta: 1849 } }, prev, FLOORS)).toEqual([]);
  });

  it('las tarifas guardadas como texto JSON también se leen', () => {
    expect(changedSeasonPriceViolations({ '679077': { baja: 1200 } }, JSON.stringify(prev), FLOORS)).toHaveLength(1);
  });

  it('una tarifa especial nueva por debajo del mínimo se rechaza; las que ya estaban no', () => {
    const old = { id: 'a', rooms: ['679091'], from: '2027-01-03', to: '2027-01-08', priceRaw: 3361.34 }; // $4,000 < 4,001
    const nueva = { id: 'b', rooms: ['679077'], from: '2027-05-01', to: '2027-05-03', priceRaw: 1000 };
    expect(changedDiscountViolations([old], [old], FLOORS, RANGES, '2026-12-07')).toEqual([]);
    const errors = changedDiscountViolations([nueva, old], [old], FLOORS, RANGES, '2026-12-07');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Habitación Doble');
  });

  it('en una tarifa especial solo cuentan las noches desde hoy', () => {
    const pasada = { id: 'c', rooms: ['679077'], from: '2026-11-01', to: '2026-11-05', priceRaw: 1000 };
    expect(changedDiscountViolations([pasada], [], FLOORS, RANGES, '2026-12-07')).toEqual([]);
  });
});

describe('precios mínimos: reservas (suma de cada noche con el descuento por estancia larga)', () => {
  it('descuento por estancia larga: 15% desde 7 noches, 25% desde 15 y 40% desde 30', () => {
    expect([1, 6, 7, 14, 15, 29, 30, 60].map(longStayMultiplier)).toEqual([1, 1, 0.85, 0.85, 0.75, 0.75, 0.6, 0.6]);
  });

  it('el mínimo de la estancia suma el de cada noche según su temporada (la noche de salida no cuenta)', () => {
    // 20 y 21 de diciembre en baja (1,602) y el 22 en alta (2,000)
    expect(stayFloor(FLOORS, '679077', '2026-12-20', '2026-12-23', RANGES)).toEqual({ total: 5204, nights: 3, discountPct: 0 });
  });

  it('una estancia corta al mínimo exacto vale; por debajo no', () => {
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-06', RANGES, 4806)).toBeNull();
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-06', RANGES, 4500)).toContain('por debajo del mínimo');
  });

  it('el margen de redondeo es de 1 peso por noche', () => {
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-06', RANGES, 4803)).toBeNull();
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-06', RANGES, 4802)).not.toBeNull();
  });

  it('opción B: el descuento por estancia larga puede bajar del mínimo por noche (precios reales del portal)', () => {
    // Doble en baja: 7 noches a $1,361 = $9,527 (-15%) y 15 noches = $18,480 (-25%, con 2 noches de media)
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-10', RANGES, 9527)).toBeNull();
    expect(stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-18', [...RANGES, { season: 'media', from: '2027-05-14', to: '2027-05-15' }], 18480)).toBeNull();
  });

  it('pero ni con descuento se puede bajar del mínimo de la estancia', () => {
    const msg = stayPriceError(FLOORS, '679077', '2027-05-03', '2027-05-10', RANGES, 7000);
    expect(msg).toContain('15% de descuento por estancia larga');
    expect(msg).toContain('9,532');
  });

  it('habitaciones sin mínimo o fechas al revés no se frenan', () => {
    expect(stayPriceError(FLOORS, '685542', '2027-05-03', '2027-05-10', RANGES, 1)).toBeNull();
    expect(stayPriceError(FLOORS, '679077', '2027-05-10', '2027-05-03', RANGES, 1)).toBeNull();
  });
});

describe('precios mínimos: cambios en reservas EXISTENTES (no se rompen las anteriores a los mínimos)', () => {
  // Reserva real anterior a los mínimos: Doble, 13 noches del 29-dic al 11-ene por $975 (muy por debajo del mínimo)
  const old = { roomId: '679077', checkIn: '2026-12-29', checkOut: '2027-01-11', price: 975 };

  it('sin cambiar el precio ni las fechas (notas, huéspedes, check-in, anticipo) siempre se puede', () => {
    expect(editedStayPriceError(FLOORS, RANGES, old, old)).toBeNull();
  });

  it('un redondeo del precio que muestra la pantalla no la bloquea', () => {
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...old, price: 974.4 })).toBeNull();
  });

  it('cambiarla a otra habitación del mismo tipo con el mismo precio se puede', () => {
    expect(editedStayPriceError(FLOORS, RANGES, { ...old, roomId: '685531' }, { ...old, roomId: '685533' })).toBeNull();
  });

  it('subirle el precio aunque siga por debajo del mínimo se puede', () => {
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...old, price: 1500 })).toBeNull();
  });

  it('bajarle el precio no', () => {
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...old, price: 500 })).toContain('lo mínimo permitido');
  });

  it('extenderla al precio antiguo por noche no; pagando el mínimo de las noches añadidas sí', () => {
    // 1 noche más (14 en total, sigue en el tramo del 15%). En estas fechas de prueba el 11-ene es temporada baja (1,602).
    // Mínimo antes: (11 × 2,000 + 2 × 1,602) × 0.85 = 21,423; después: (11 × 2,000 + 3 × 1,602) × 0.85 = 22,785
    const ext = { ...old, checkOut: '2027-01-12' };
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...ext, price: 975 + 75 })).toContain('su precio actual');
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...ext, price: 975 + 1362 })).toBeNull();
  });

  it('si al extender pasa a un tramo de más descuento, cuenta el mínimo ya con ese descuento', () => {
    // 15 noches: el tramo del 25% deja el mínimo total por debajo del de 13 noches: extender no exige más
    expect(editedStayPriceError(FLOORS, RANGES, old, { ...old, checkOut: '2027-01-13', price: 975 })).toBeNull();
  });

  it('una reserva que ya cumplía el mínimo se rige por el mínimo normal', () => {
    const ok = { roomId: '679077', checkIn: '2027-05-03', checkOut: '2027-05-06', price: 4806 };
    expect(editedStayPriceError(FLOORS, RANGES, ok, { ...ok, price: 4806 })).toBeNull();
    expect(editedStayPriceError(FLOORS, RANGES, ok, { ...ok, price: 4000 })).toContain('4,806');
  });

  it('pasarla a una habitación más cara con el mismo precio no (sube el mínimo y no el precio)', () => {
    const ok = { roomId: '679077', checkIn: '2027-05-03', checkOut: '2027-05-06', price: 4806 };
    expect(editedStayPriceError(FLOORS, RANGES, ok, { ...ok, roomId: '679091' })).not.toBeNull();
  });

  it('habitaciones sin mínimo nunca se frenan', () => {
    const r = { roomId: '685542', checkIn: '2027-05-03', checkOut: '2027-05-06', price: 1 };
    expect(editedStayPriceError(FLOORS, RANGES, r, { ...r, price: 0 })).toBeNull();
  });
});
