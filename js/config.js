// Identificadores propios de esta app. Todo lo que comparte origen con otras
// apps en GitHub Pages (IndexedDB, cachés, localStorage) usa estos nombres.
export const APP_ID = 'preparacion-atletica';
export const APP_VERSION = '0.4.0'; // debe coincidir con VERSION en sw.js
export const DB_NAME = 'pfa-preparacion-atletica';
export const CACHE_PREFIX = 'pfa-'; // usado en sw.js

// Versión del formato de datos. Cada cambio de estructura incrementa este
// número y añade una migración en migrations.js. Nunca se reutiliza.
export const SCHEMA_VERSION = 1;
