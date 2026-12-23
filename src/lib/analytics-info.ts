/**
 * Textos del botón (i) de Analytics. Describen lo que calculan `analytics/page.tsx` y `analytics-metrics.ts`:
 * si cambia una fórmula allí, hay que cambiarla también aquí.
 */
type StatInfo = { title: string; use: string; formula: string; note?: string };

const info = {
  utilidad: {
    title: 'Utilidad neta del periodo',
    use: 'Dice cuánto ha ganado o perdido el hotel en las fechas elegidas.',
    formula: 'Ingresos devengados\n− Comisiones de canales\n− Impuestos retenidos\n− Egresos operativos\n− Gastos financieros (tarjeta de crédito)',
    note: 'No restan la obra, los ajustes de saldo, los retiros personales ni los traspasos. Con un canal elegido muestra solo lo que deja ese canal (ingresos − comisiones − retenidos), sin restar gastos.',
  },
  ingresos: {
    title: 'Ingresos devengados',
    use: 'Lo que valen las noches de estancia que caen en el periodo, se hayan cobrado o no.',
    formula: 'Suma, por cada reserva:\n(precio ÷ noches de la reserva) × noches dentro del periodo',
    note: 'Incluye las habitaciones 500 y 600. No cuentan las canceladas, las pendientes de confirmar ni los bloqueos.',
  },
  comisiones: {
    title: 'Comisiones e impuestos retenidos',
    use: 'Lo que se quedan Booking, Airbnb, Expedia y demás canales antes de que el dinero llegue al hotel.',
    formula: 'Comisión de cada reserva, repartida por sus noches dentro del periodo\n(Booking y Expedia: comisión + 16% de IVA)\n\nAparte: impuestos que retienen Booking y Airbnb',
  },
  operativos: {
    title: 'Egresos operativos',
    use: 'Lo que cuesta hacer funcionar el hotel: nómina, proveedores, suministros, impuestos…',
    formula: 'Suma de los gastos de Finanzas con fecha en el periodo',
    note: 'Se dejan fuera: retiros personales, traspasos entre cuentas, ajustes de saldo, tarjeta de crédito, obra y los apuntes de comisiones que ya se restan desde su reserva. Los dólares y euros se pasan a pesos con el cambio de hoy.',
  },
  personales: {
    title: 'Egresos personales',
    use: 'El dinero retirado para gastos privados. No es gasto del hotel y no resta a la utilidad.',
    formula: 'Suma de los gastos con categoría "Personal" en el periodo',
  },
  ocupacion: {
    title: 'Porcentaje de ocupación',
    use: 'Qué parte de las habitaciones se ha vendido.',
    formula: 'Noches ocupadas ÷ noches disponibles × 100\nNoches disponibles = 21 habitaciones × días del periodo',
    note: 'Solo las 21 habitaciones de Beds24 (sin 500 ni 600). Los días anteriores al primer dato guardado no cuentan como disponibles.',
  },
  adr: {
    title: 'ADR (tarifa promedio diaria)',
    use: 'A cuánto se vende, de media, cada noche.',
    formula: 'Ingresos devengados ÷ noches vendidas',
    note: 'Incluye las habitaciones 500 y 600.',
  },
  revpar: {
    title: 'RevPAR (ingreso por habitación disponible)',
    use: 'Cuánto ingresa cada habitación disponible, esté ocupada o no. Junta precio y ocupación en una sola cifra.',
    formula: 'Ingresos de las 21 habitaciones ÷ noches disponibles',
    note: 'Es parecido a ADR × ocupación, pero no siempre idéntico: el ADR incluye las habitaciones 500 y 600 y el RevPAR no.',
  },
  estancia: {
    title: 'Estancia media y cancelación',
    use: 'Cuántas noches se queda de media cada huésped y cuántas reservas se cancelan.',
    formula: 'Estancia media = noches totales de las reservas que llegan en el periodo ÷ número de esas reservas\n\nCancelación = reservas canceladas ÷ todas las reservas del periodo × 100',
    note: 'No cuentan las pendientes de confirmar ni los bloqueos.',
  },
  canales: {
    title: 'Desglose por canal de venta',
    use: 'De dónde llegan las reservas y cuánto deja cada canal.',
    formula: 'Ingresos, comisiones y retenidos de las noches de cada canal\nPorcentaje = noches del canal ÷ noches totales × 100',
    note: 'Muestra siempre todos los canales, aunque haya uno elegido arriba.',
  },
  habitaciones: {
    title: 'Rendimiento por habitación',
    use: 'Compara qué habitaciones se venden más y cuáles dejan más dinero.',
    formula: 'Ocupación = noches ocupadas ÷ días del periodo × 100\nADR = ingresos de la habitación ÷ sus noches\nCheck-ins y huéspedes = reservas que llegan en el periodo',
  },
  utilidadAnual: {
    title: 'Utilidad neta anual',
    use: 'Compara mes a mes lo ganado o perdido en dos años.',
    formula: 'Ingresos devengados − comisiones − retenidos − egresos operativos − gastos financieros',
    note: 'Las gráficas anuales son de todos los canales.',
  },
  ingresosAnual: {
    title: 'Ingresos devengados por mes',
    use: 'Compara mes a mes lo que valen las noches de estancia en dos años.',
    formula: 'Suma, por cada reserva:\n(precio ÷ noches de la reserva) × noches dentro del mes',
  },
  operativosAnual: {
    title: 'Egresos operativos por mes',
    use: 'Compara mes a mes lo que cuesta hacer funcionar el hotel.',
    formula: 'Suma de los gastos del mes, sin retiros personales, traspasos, ajustes de saldo, tarjeta de crédito ni obra',
  },
  personalesAnual: {
    title: 'Egresos personales por mes',
    use: 'Compara mes a mes el dinero retirado para gastos privados.',
    formula: 'Suma de los gastos con categoría "Personal" en el mes',
  },
  ocupacionAnual: {
    title: 'Ocupación por mes',
    use: 'Compara mes a mes qué parte de las habitaciones se ha vendido.',
    formula: 'Noches ocupadas ÷ (21 habitaciones × días del mes) × 100',
    note: 'Solo las 21 habitaciones de Beds24. En el primer mes con datos se cuentan los días desde el primer dato guardado.',
  },
} satisfies Record<string, StatInfo>;

export type StatKey = keyof typeof info;
export const STAT_INFO: Record<StatKey, StatInfo> = info;
