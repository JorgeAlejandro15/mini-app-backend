export interface ErrorDetail {
  field: string;
  message: string;
}

export const ERROR_CATALOG = {
  BAD_REQUEST: {
    statusCode: 400,
    message:
      'No pudimos leer la solicitud. Revisa los datos e inténtalo de nuevo.',
  },
  VALIDATION_ERROR: {
    statusCode: 400,
    message: 'Revisa los datos enviados e inténtalo de nuevo.',
  },
  PRODUCT_NOT_FOUND: {
    statusCode: 404,
    message: 'El producto seleccionado no está disponible.',
  },
  PAYMENTS_NOT_CONFIGURED: {
    statusCode: 503,
    message: 'Los pagos no están disponibles en este momento.',
  },
  PAYMENT_NOT_FOUND: {
    statusCode: 404,
    message: 'No encontramos la factura solicitada.',
  },
  PAYMENT_PENDING: {
    statusCode: 409,
    message:
      'El pago aún no se ha confirmado. Vuelve a comprobarlo en unos segundos.',
  },
  PAYMENT_EXPIRED: {
    statusCode: 410,
    message: 'La factura ha caducado. Crea una nueva para continuar.',
  },
  PAYMENT_CANCELLED: { statusCode: 409, message: 'El pago fue cancelado.' },
  PAYMENT_FAILED: { statusCode: 409, message: 'El pago no se completó.' },
  PAYMENT_AMOUNT_MISMATCH: {
    statusCode: 409,
    message:
      'No pudimos validar el importe del pago. No se ha emitido ningún permiso.',
  },
  PAYMENT_REFERENCE_MISMATCH: {
    statusCode: 409,
    message:
      'No pudimos validar la referencia del pago. No se ha emitido ningún permiso.',
  },
  PAYMENT_PROVIDER_ERROR: {
    statusCode: 502,
    message:
      'No pudimos comunicarnos con QvaPay. Inténtalo de nuevo en unos minutos.',
  },
  IDEMPOTENCY_KEY_REUSED: {
    statusCode: 409,
    message:
      'La solicitud se repitió con datos distintos. Recarga la página e inténtalo de nuevo.',
  },
  REQUEST_IN_PROGRESS: {
    statusCode: 409,
    message:
      'Tu solicitud anterior aún se está procesando. Espera unos segundos.',
  },
  INVALID_WEBHOOK_SIGNATURE: { statusCode: 401, message: 'No autorizado.' },
  STALE_WEBHOOK: { statusCode: 401, message: 'No autorizado.' },
  PERMISSION_REQUIRED: {
    statusCode: 401,
    message: 'Necesitas un pago confirmado para realizar esta operación.',
  },
  PERMISSION_INVALID: {
    statusCode: 401,
    message: 'El permiso no es válido. Vuelve a iniciar la operación.',
  },
  PERMISSION_EXPIRED: {
    statusCode: 410,
    message: 'El permiso ha caducado. Realiza un nuevo pago para continuar.',
  },
  PERMISSION_ALREADY_USED: {
    statusCode: 409,
    message: 'Este permiso ya se usó para publicar otro catálogo.',
  },
  GRANT_EXHAUSTED: {
    statusCode: 409,
    message: 'Ya usaste todas las descargas incluidas en tu pago.',
  },
  CATALOG_NOT_FOUND: {
    statusCode: 404,
    message: 'El catálogo no existe o el enlace es incorrecto.',
  },
  CATALOG_EXPIRED: { statusCode: 410, message: 'Este catálogo ha caducado.' },
  DELIVERY_NOT_FOUND: {
    statusCode: 404,
    message: 'Este enlace de descarga no existe. Vuelve a generar el archivo.',
  },
  DELIVERY_EXPIRED: {
    statusCode: 410,
    message:
      'Este enlace de descarga caducó o ya se usó. Vuelve a generar el archivo.',
  },
  PAYLOAD_TOO_LARGE: {
    statusCode: 413,
    message:
      'El contenido es demasiado grande. Reduce el tamaño de las imágenes o del catálogo.',
  },
  UNSUPPORTED_MEDIA_TYPE: {
    statusCode: 415,
    message: 'El formato enviado no es compatible. Envía JSON.',
  },
  RATE_LIMITED: {
    statusCode: 429,
    message:
      'Has hecho demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
  },
  ROUTE_NOT_FOUND: {
    statusCode: 404,
    message: 'El recurso solicitado no existe.',
  },
  SERVICE_UNAVAILABLE: {
    statusCode: 503,
    message:
      'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos minutos.',
  },
  STORAGE_CAPACITY_EXCEEDED: {
    statusCode: 503,
    message:
      'No hay espacio disponible para publicar catálogos en este momento. No se ha realizado ningún cobro ni se ha consumido ningún permiso. Inténtalo más tarde.',
  },
  STORAGE_CAPACITY_UNAVAILABLE: {
    statusCode: 503,
    message:
      'No pudimos verificar el espacio de almacenamiento. No se ha realizado ningún cobro ni se ha consumido ningún permiso. Inténtalo de nuevo en unos minutos.',
  },
  REDIS_CAPACITY_EXCEEDED: {
    statusCode: 503,
    message:
      'El servicio de pagos alcanzó su límite temporal. Inténtalo más tarde.',
  },
  REDIS_CAPACITY_UNAVAILABLE: {
    statusCode: 503,
    message:
      'No pudimos comprobar la disponibilidad del servicio de pagos. Inténtalo en unos minutos.',
  },
  INTERNAL_ERROR: {
    statusCode: 500,
    message:
      'No pudimos completar la operación. Inténtalo de nuevo; si persiste, comparte la referencia de la solicitud.',
  },
} as const;

export type AppErrorCode = keyof typeof ERROR_CATALOG;
