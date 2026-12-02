export const CATALOG_MAX_BYTES = 5 * 1024 * 1024;

/** El ciphertext de una entrega nunca supera el body limit global de 5 MiB. */
export const DELIVERY_MAX_BYTES = 5 * 1024 * 1024;
/** Tope de objetos efímeros para que un flood no agote la cuota de 500 MB. */
export const DELIVERY_MAX_OBJECTS = 1000;
export const DELIVERY_PREFIX = 'deliveries/';
