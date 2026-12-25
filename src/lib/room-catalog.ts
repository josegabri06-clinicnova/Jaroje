import { getRoomPhotos } from '@/lib/room-photos';

/** Tipo de habitación que se vende en el portal */
export interface CatalogRoom {
  key: string;
  roomId: string;
  name: string;
  name_en: string;
  capacity: number;
  maxCapacity: number;
  capacityText: string;
  capacityText_en: string;
  features: string[];
  features_en: string[];
  /** Portada ligera (la foto 1 reducida, unos 30 KB) servida por la propia web; si se cambia la foto 1 hay que regenerarla */
  cover: string;
  /** Miniatura borrosa incrustada: se ve al instante mientras llega la portada */
  blur: string;
  photos: string[];
  totalUnits: number;
}

/**
 * Lo que no cambia de cada tipo de habitación. Lo usan el servidor (para cotizar) y el portal de venta, que así enseña las
 * habitaciones al momento y solo espera al servidor para el precio y la disponibilidad.
 */
export const ROOM_CATALOG: CatalogRoom[] = [
  {
    key: 'doble',
    roomId: '679077',
    name: 'Habitación Doble',
    name_en: 'Standard Room (Habitación Doble)',
    capacity: 4,
    maxCapacity: 4,
    capacityText: 'Capacidad máx. 4 personas',
    capacityText_en: 'Max capacity 4 guests',
    features: [
      'Capacidad máxima 4 personas',
      '1 dormitorio con aire acondicionado y Smart TV',
      '2 camas matrimoniales',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Frigobar - Microondas - Cafetera (Sin cocina)'
    ],
    features_en: [
      'Maximum capacity 4 people',
      '1 bedroom with air conditioning and Smart TV',
      '2 double beds',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Minibar - Microwave - Coffee maker (No kitchen)'
    ],
    cover: '/fotos/doble.webp',
    blur: 'data:image/webp;base64,UklGRlAAAABXRUJQVlA4IEQAAADwAQCdASoQAAwABABoJQBOgBaolylcD4AA/fuh0rqMz1vebKu+PJDwP23RYXu/dB2Xbk+UVqp7YVT0adJ/+u8TlLoAAA==',
    photos: getRoomPhotos('doble', 9),
    totalUnits: 6
  },
  {
    key: '1rec',
    roomId: '679087',
    name: 'Condominio de 1 dormitorio',
    name_en: 'Condominium 1R (1 Bedroom)',
    capacity: 4,
    maxCapacity: 4,
    capacityText: 'Capacidad máx. 4 personas (1 dormitorio privado)',
    capacityText_en: 'Max capacity 4 guests (1 private bedroom)',
    features: [
      'Capacidad máxima 4 personas',
      '1 dormitorio con aire acondicionado y Smart TV',
      '2 camas matrimoniales',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Comedor para 4 personas, cocina equipada y Terraza privada'
    ],
    features_en: [
      'Maximum capacity 4 people',
      '1 bedroom with air conditioning and Smart TV',
      '2 double beds',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Dining room for 4 people, equipped kitchen and private terrace'
    ],
    cover: '/fotos/1rec.webp',
    blur: 'data:image/webp;base64,UklGRmAAAABXRUJQVlA4IFQAAAAwAgCdASoQAAwABABoJagCdH8AE7drp1nSgAD8YOW23NactrYpVn2EAM43cHUmNnJc6+hws2MFX9GTtCgpMe4hOekADRjDWUAt7Ij5dsQidSHqwAA=',
    photos: getRoomPhotos('1rec', 11),
    totalUnits: 1
  },
  {
    key: '2rec',
    roomId: '679091',
    name: 'Condominio de 2 dormitorios',
    name_en: 'Condominium 2R (2 Bedrooms)',
    capacity: 6,
    maxCapacity: 8,
    capacityText: 'Capacidad máx. 8 personas (Base 6 · hasta 2 adicionales con costo)',
    capacityText_en: 'Max capacity 8 guests (Base 6 · up to 2 extra with fee)',
    features: [
      'Capacidad máxima 6 personas (+2 con costo adicional)',
      '2 dormitorios con aire acondicionado y Smart TV',
      'Dormitorio principal con 2 camas matrimoniales',
      'Dormitorio secundario con 1 cama King Size',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Sala con sofá tipo escuadra y ventilador de techo',
      'Comedor para 6 personas',
      'Cocina totalmente equipada con barra desayunadora',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ],
    features_en: [
      'Maximum capacity 6 people (+2 with extra fee)',
      '2 bedrooms with air conditioning and Smart TV',
      'Master bedroom with 2 double beds',
      'Second bedroom with 1 King Size bed',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Living room with L-shaped sofa and ceiling fan',
      'Dining room for 6 people',
      'Fully equipped kitchen with breakfast bar',
      'Laundry area (without washer/dryer)'
    ],
    cover: '/fotos/2rec.webp',
    blur: 'data:image/webp;base64,UklGRlYAAABXRUJQVlA4IEoAAADwAQCdASoQAAwABABoJYgCdACUW0cVUAAA/sUVg/xqUgu3Qa9B4ngNVLIO2AkltMMIgbcKOSbe57LC3mLY4PwlRjzLa+c4YWEwAA==',
    photos: getRoomPhotos('2rec', 17),
    totalUnits: 6
  },
  {
    key: '3rec',
    roomId: '679092',
    name: 'Condominio de 3 dormitorios',
    name_en: 'Condominium 3R (3 Bedrooms)',
    capacity: 10,
    maxCapacity: 12,
    capacityText: 'Capacidad máx. 12 personas (Base 10 · hasta 2 adicionales con costo)',
    capacityText_en: 'Max capacity 12 guests (Base 10 · up to 2 extra with fee)',
    features: [
      'Capacidad máxima 10 personas (+2 con costo adicional)',
      '3 dormitorios con aire acondicionado y Smart TV',
      'Dormitorio principal con 1 cama King Size',
      '2 dormitorios secundarios con 2 camas matrimoniales cada uno',
      'WiFi de alta velocidad',
      '2 baños completos con agua caliente',
      'Sala con sofá tipo escuadra y ventilador de techo',
      'Comedor para 10 personas',
      'Cocina totalmente equipada con barra desayunadora',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ],
    features_en: [
      'Maximum capacity 10 people (+2 with extra fee)',
      '3 bedrooms with air conditioning and Smart TV',
      'Master bedroom with 1 King Size bed',
      '2 secondary bedrooms with 2 double beds each',
      'High-speed WiFi',
      '2 full bathrooms with hot water',
      'Living room with L-shaped sofa and ceiling fan',
      'Dining room for 10 people',
      'Fully equipped kitchen with breakfast bar',
      'Laundry area (without washer/dryer)'
    ],
    cover: '/fotos/3rec.webp',
    blur: 'data:image/webp;base64,UklGRlIAAABXRUJQVlA4IEYAAAAQAgCdASoQAAwABABoJYgCdAD6aQiT7rQAAPxyD3Pkk2h/VNGon+9q+NEV+am8IMNHO8n1iMiiRj5BfMWKtXcQrfQM4gAA',
    photos: getRoomPhotos('3rec', 21),
    totalUnits: 7
  },
  {
    key: 'casa',
    roomId: '679093',
    name: 'Casa de Lujo',
    name_en: 'Luxury House (Casa de Lujo)',
    capacity: 12,
    maxCapacity: 16,
    capacityText: 'Capacidad máx. 16 personas (Base 12 · hasta 4 adicionales con costo)',
    capacityText_en: 'Max capacity 16 guests (Base 12 · up to 4 extra with fee)',
    features: [
      'Capacidad máxima 12 personas (+4 con costo adicional)',
      'PLANTA ALTA: 3 dormitorios con aire acondicionado, baño privado y Smart TV',
      'Dormitorio principal con 2 camas queen, 2 individuales y tina de hidromasaje',
      'Dormitorio 2 con 2 camas queen',
      'Dormitorio 3 con 1 cama king',
      'WiFi de alta velocidad y 3 baños completos en planta alta',
      'Sala de estar en planta alta',
      'PLANTA BAJA: Comedor para 12 personas',
      'Cocina totalmente equipada con antecomedor para 8 personas',
      'Sala completa y aire acondicionado en planta baja',
      '1/2 baño en planta baja',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ],
    features_en: [
      'Maximum capacity 12 people (+4 with extra fee)',
      'UPPER FLOOR: 3 bedrooms with air conditioning, private bathroom and Smart TV',
      'Master bedroom with 2 queen beds, 2 single beds and jacuzzi tub',
      'Bedroom 2 with 2 queen beds',
      'Bedroom 3 with 1 king bed',
      'High-speed WiFi and 3 full bathrooms on upper floor',
      'Sitting area on upper floor',
      'GROUND FLOOR: Dining room for 12 people',
      'Fully equipped kitchen with breakfast nook for 8 people',
      'Complete living room with air conditioning on ground floor',
      '1/2 bathroom on ground floor',
      'Laundry area (without washer/dryer)'
    ],
    cover: '/fotos/casa.webp',
    blur: 'data:image/webp;base64,UklGRmQAAABXRUJQVlA4IFgAAADwAQCdASoQAAwABABoJYwCdADPfhWi2HgA90/JNWqDN2uwu1mySa8NQD63TCXXGVjKlR7cT5mzRYPfGpiusrIlDonEE47G2roEf8nR2KytOytnKRmeAAAA',
    photos: getRoomPhotos('casa', 23),
    totalUnits: 1
  }
];
