<p align="center">
  <strong>QvaTools Backend</strong><br />
  Pagos verificados, permisos firmados y catálogos públicos para una miniApp de QvaPay
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" />
  <img alt="NestJS" src="https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white" />
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white" />
  <img alt="Redis" src="https://img.shields.io/badge/Redis-5-DC382D?logo=redis&logoColor=white" />
  <img alt="Cloudflare R2" src="https://img.shields.io/badge/Cloudflare-R2-F38020?logo=cloudflare&logoColor=white" />
  <img alt="Jest" src="https://img.shields.io/badge/Jest-30-C21325?logo=jest&logoColor=white" />
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white" />
</p>

## Por qué este proyecto

QvaTools es una miniApp de QvaPay con tres herramientas: calculadora de precios, catálogos QR y cotizaciones PDF. Este repositorio es el backend que hace posible cobrar por ellas sin base de datos, sin guardar datos personales y dentro del free tier de Cloudflare R2.

El reto no es el CRUD: es **cobrar y desbloquear funcionalidades de forma segura**. El servidor define los precios, verifica cada pago contra QvaPay, emite permisos JWT con caducidad y publica catálogos estáticos en un bucket privado. Todo el estado transitorio vive en Redis con TTL, operaciones atómicas e idempotencia.

## Lo que demuestra

- **Pagos verificados en servidor.** El navegador solo envía un `productId`; nunca un importe. La factura se crea con el precio autorizado del backend y se confirma consultando la transacción real o un webhook firmado.
- **Permisos firmados con grants.** JWT HS256 con `iss`/`aud`, `jti`/`sub` = `orderId` y expiración individual por funcionalidad. Un JWT vigente puede contener un grant ya vencido y se rechaza igualmente.
- **Consistencia sin ORM.** Redis con `SET NX`, locks cortos y escrituras monotónicas: una orden pagada nunca retrocede, dos webhooks no emiten tokens distintos y un reintento devuelve el mismo resultado.
- **Idempotencia de extremo a extremo.** Crear factura admite `Idempotency-Key`; verificar y publicar son idempotentes; publicar dos veces el mismo catálogo devuelve el mismo enlace y uno distinto devuelve `409`.
- **Free tier como restricción de diseño.** Gate conservador de 9 GB usables sobre R2 Standard, medición con `ListObjectsV2`, fail closed si no se puede medir y visibilidad en health.
- **Gate de Redis antes de cobrar.** Presupuesto mensual de comandos de Upstash medido con su Developer API, margen de seguridad, fail closed si no se puede medir y descarga degradada de entregas ya pagadas.
- **Seguridad por defecto.** Catálogo de errores estable, `requestId` en cada respuesta, `Cache-Control` correcto, CORS explícito, throttling por endpoint y logs JSON sin secretos ni PII.
- **Puertos y adaptadores.** Redis, R2 y QvaPay tienen implementaciones reales y dobles en memoria/fake para desarrollo y tests. Los dobles nunca se registran en producción.
- **Calidad verificada.** TDD en cada módulo, pruebas unitarias y e2e; ESLint tipado, TypeScript estricto en nulos y build de producción.

## Stack

| Pieza | Elección | Motivo |
| --- | --- | --- |
| Runtime | Node.js >= 20.19, TypeScript CommonJS | Compatibilidad y despliegue sencillo |
| Framework | NestJS 11 + Fastify 5 | Módulos, inyección y HTTP de alto rendimiento |
| Persistencia | Redis + adaptador en memoria | Estado transitorio con TTL, sin base de datos |
| Almacenamiento | Cloudflare R2 Standard | Catálogos privados dentro del free tier |
| Pagos | QvaPay API v2 | Facturas y verificación de transacciones |
| Auth | JWT HS256 + HMAC-SHA256 | Permisos de pago y webhooks verificables |
| Tests | Jest + Supertest | Unitarios y e2e con fakes de infraestructura |

## Arquitectura

```text
Frontend (React, fuera de este repo)
        |
        |  productId, orderId, permisos
        v
NestJS 11 + Fastify 5  --->  QvaPay API v2
        |                        create_invoice
        |                        transactions/:uuid
        |
        +---> Redis (TTL, locks, idempotencia)
        +---> Cloudflare R2 (catálogos privados)
        +---> stdout (logs JSON con requestId)
```

El código se organiza por feature y por puertos/adaptadores:

```text
src/
  common/
    config/        # validación tipada del entorno
    errors/        # AppError, catálogo, filtro global
    logging/       # requestId, contexto, logs JSON
    clock/         # reloj inyectable para tests
    http/          # throttling por endpoint
    utils/         # dinero y slugs
  infrastructure/
    redis/         # KeyValueStore: Redis o memoria
    storage/       # ObjectStorage y capacidad: R2 o memoria
    qvapay/        # cliente HTTP real + contrato del fake
  modules/
    health/        # estado de Redis, R2 y capacidad
    products/      # precios autorizados del servidor
    payments/      # create, verify, webhook, permisos
    catalogs/      # publicar, leer, caducar
    deliveries/    # ciphertext efímero con token de un solo uso
test/              # e2e, fakes y utilidades de testing
```

## Flujo de pago

1. El frontend pide una factura con `POST /api/payments/create` enviando solo `{ "productId": "catalog-30d" }`.
2. El backend resuelve el precio, guarda la orden en Redis **antes** de llamar a QvaPay y crea la factura.
3. El usuario paga con `QvaPay.payments.payInvoice()` en el frontend.
4. El backend confirma el pago por `POST /api/payments/verify` o por el webhook firmado de QvaPay.
5. Si el pago es válido, emite un permiso JWT; el frontend lo guarda en `sessionStorage`.
6. Con `Authorization: Bearer <permiso>`, el frontend publica el catálogo en `POST /api/catalogs/publish`.

El backend **nunca acepta importes del cliente ni simula pagos**. El Modo prueba es una función del panel de QvaPay, no del backend. No existe un endpoint para acuñar permisos.

## API

| Método | Ruta | Acceso | Cache-Control |
| --- | --- | --- | --- |
| `GET` | `/api/health` | público | `no-store` |
| `GET` | `/api/products` | público | `public, max-age=60` |
| `POST` | `/api/payments/create` | público, `Idempotency-Key` opcional | `no-store` |
| `POST` | `/api/payments/verify` | público | `no-store` |
| `POST` | `/api/payments/webhook` | firma HMAC de QvaPay | `no-store` |
| `POST` | `/api/catalogs/publish` | Bearer con grant `catalog:publish` | `no-store` |
| `GET` | `/api/catalogs/:slug` | público | `public, max-age=60` |
| `POST` | `/api/deliveries` | público, `application/octet-stream`, throttle `delivery` | `no-store` |
| `GET` | `/api/deliveries/:id` | `x-delivery-token` de un solo uso | `no-store` |
| `GET` | `/api/docs` | público si `SWAGGER_ENABLED=true` | — |

`GET /api/catalogs/:slug` devuelve `410 CATALOG_EXPIRED` si el catálogo existe pero caducó, y `404 CATALOG_NOT_FOUND` si no existe. Los errores de esa ruta llevan `Cache-Control: no-store`.

`POST /api/deliveries` responde `{ id, token, expiresAt }`; el token viaja solo en la cabecera `x-delivery-token` al leer. `GET /api/deliveries/:id` devuelve `404 DELIVERY_NOT_FOUND` si el id o el token no son válidos, y `410 DELIVERY_EXPIRED` si ya se usó o caducó. Las respuestas 503 de cuota solo exponen `code`, `message`, `requestId` y `Retry-After`.

### Ejemplo de creación

```bash
curl -X POST http://localhost:3000/api/payments/create \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 7a0c2f8e-1c4b-4b57-9d2a-6e9f3d1c8b21" \
  -d '{"productId":"catalog-30d"}'
```

```json
{
  "orderId": "4f6c1d2e-8a3b-4c5d-9e0f-1a2b3c4d5e6f",
  "transactionUuid": "8c7b6a5d-4e3f-2a1b-9c8d-7e6f5a4b3c2d",
  "amount": "0.99",
  "amountCents": 99,
  "currency": "USD",
  "expiresAt": "2026-01-01T00:15:00.000Z",
  "payUrl": "https://pay.qvapay.com/..."
}
```

## Contrato de errores

Todas las respuestas de error comparten la misma forma, incluso las de Fastify (body demasiado grande, JSON inválido o ruta inexistente):

```json
{
  "statusCode": 409,
  "code": "PAYMENT_AMOUNT_MISMATCH",
  "message": "No pudimos validar el importe del pago. No se ha emitido ningún permiso.",
  "details": [],
  "requestId": "2f1c9a7e-5b4d-4e3a-8c6f-0d9b8a7c6e5f"
}
```

- `x-request-id` viaja en cada respuesta y permite correlacionar logs.
- `Retry-After` aparece cuando la operación se puede reintentar.
- Los 5xx nunca incluyen `stack`, `cause`, URLs de Redis/R2, cuerpos de QvaPay ni `transaction_uuid`.
- Los `503 STORAGE_CAPACITY_EXCEEDED` y `STORAGE_CAPACITY_UNAVAILABLE` solo exponen `code`, `message`, `requestId` y, si aplica, `Retry-After`.

## Puesta en marcha

Requisitos: Node.js >= 20.19, pnpm, y Redis + R2 solo en producción. En desarrollo/test se usan adaptadores en memoria si faltan.

```bash
pnpm install
cp .env.example .env
pnpm start:dev      # http://localhost:3000/api
pnpm build          # typecheck + compilación a dist/
pnpm lint           # ESLint tipado con --fix
pnpm test           # pruebas unitarias
pnpm test:e2e       # pruebas end-to-end
pnpm start:prod     # requiere build previo
```

Un solo caso:

```bash
pnpm test -- payment.store
pnpm test:e2e -- payments.e2e-spec
```

### Variables de entorno

La lista completa, con valores de ejemplo y comentarios, está en [`.env.example`](.env.example).

| Grupo | Variables | Nota |
| --- | --- | --- |
| Siempre | `PERMISSION_SECRET` | Firma permisos JWT y tokens de entrega; en producción se exige un valor propio, no el de ejemplo |
| Servidor | `NODE_ENV`, `PORT`, `LOG_LEVEL` | `production` activa validaciones estrictas |
| QvaPay | `QVAPAY_APP_ID`, `QVAPAY_APP_SECRET`, `QVAPAY_WEBHOOK_URL` | Las dos primeras son obligatorias en producción |
| Redis | `REDIS_URL`, `REDIS_KEY_PREFIX` | `REDIS_URL` obligatoria en producción |
| Upstash free tier | `UPSTASH_EMAIL`, `UPSTASH_API_KEY`, `UPSTASH_DATABASE_ID`, `UPSTASH_API_BASE_URL` | Las tres primeras son obligatorias en producción; la API key debe ser read-only |
| Redis capacity | `REDIS_FREE_TIER_COMMANDS`, `REDIS_COMMAND_SAFETY_MARGIN`, `REDIS_COMMAND_WARNING_PERCENT`, `REDIS_ORDER_COMMAND_RESERVE`, `REDIS_STATS_CACHE_SECONDS` | Presupuesto del gate de ventas |
| Redis resiliencia | `REDIS_COMMAND_TIMEOUT_MS`, `REDIS_RETRY_ATTEMPTS`, `REDIS_RETRY_BACKOFF_MS`, `REDIS_CIRCUIT_FAILURES`, `REDIS_CIRCUIT_COOLDOWN_SECONDS` | Timeout, reintentos y circuit breaker |
| R2 | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` | Las cuatro primeras son obligatorias en producción; `R2_ENDPOINT` se deriva de la cuenta |
| R2 free tier | `R2_FREE_TIER_STORAGE_BYTES`, `R2_STORAGE_SAFETY_MARGIN_BYTES`, `R2_STORAGE_WARNING_PERCENT` | Límites del gate de capacidad |
| Catálogos | `CATALOG_STORAGE_DRIVER`, `PUBLIC_CATALOG_BASE_URL` | `memory` prohibido en producción |
| Entregas | `DELIVERY_TTL_SECONDS`, `DELIVERY_MAX_BYTES`, `DELIVERY_STORAGE_QUOTA_BYTES`, `THROTTLE_DELIVERY_LIMIT` | Ciphertext efímero; el máximo no supera 5 MiB |
| HTTP | `CORS_ORIGINS`, `TRUST_PROXY`, `THROTTLE_*`, `SWAGGER_ENABLED` | Orígenes explícitos, nunca `*` |

> **Nunca envíes al frontend** `QVAPAY_APP_SECRET`, `R2_SECRET_ACCESS_KEY` ni `PERMISSION_SECRET`. El frontend solo recibe el permiso JWT firmado y los datos públicos del catálogo.

En producción el arranque falla si falta QvaPay, Redis, Upstash o R2, o si `CATALOG_STORAGE_DRIVER=memory`.

## Webhook de QvaPay

- La URL debe ser pública y estar registrada en QvaPay (`QVAPAY_WEBHOOK_URL`).
- Firma esperada: `x-qvapay-signature: sha256=<hex>`, HMAC-SHA256 del **cuerpo crudo** con `QVAPAY_APP_SECRET`.
- Se compara con `crypto.timingSafeEqual` y se valida `x-qvapay-timestamp` con una ventana corta (`QVAPAY_WEBHOOK_TOLERANCE_SECONDS`).
- La firma se verifica **antes** de validar el DTO y se responde `2xx` solo tras persistir el evento.
- QvaPay reintenta a los 5 y 30 segundos; la idempotencia por `transaction_uuid` evita duplicados.
- Un webhook puede llegar antes de que el backend guarde `transaction_uuid`: la orden existe en estado `creating` y se resuelve por `remote_id`.

## Cloudflare R2: solo free tier Standard

El bucket es privado y el backend solo usa **R2 Standard dentro del free tier**: 10 GB-mes, 1.000.000 operaciones Class A/mes, 10.000.000 Class B/mes y egress gratis. No se habilita Infrequent Access ni ninguna función de pago. El free tier es por cuenta: no compartas la cuenta R2 con otros buckets o entornos, o el gate de 9 GB no cubrirá ese uso extra.

- `usable = R2_FREE_TIER_STORAGE_BYTES - R2_STORAGE_SAFETY_MARGIN_BYTES` → por defecto `10.000.000.000 - 1.000.000.000 = 9.000.000.000` bytes.
- `R2_FREE_TIER_STORAGE_BYTES` tiene máximo 10.000.000.000 y `R2_STORAGE_SAFETY_MARGIN_BYTES` mínimo 1.000.000.000 en el validador.
- El token de R2 necesita `ListObjectsV2`/`ListBucket` además de lectura/escritura. Sin ese permiso la capacidad queda `unknown` y las ventas de catálogo se bloquean.
- El free tier se factura por GB-mes redondeando hacia arriba; el margen de 1 GB absorbe redondeo, metadatos y publicaciones concurrentes.
- Lifecycle opcional a 91 días para catálogos huérfanos. El enlace público apunta al frontend y este consume esta API; el backend devuelve la URL al publicar.
- `GET /api/health` expone `checks.catalogStorage.capacity` con `status` (`ok | warning | blocked | unknown`), `usedBytes`, `usableBytes` y `remainingBytes`.
- `blocked` significa que no cabe un catálogo de tamaño máximo; uno más pequeño todavía puede pasar la comprobación real.
- `POST /api/payments/create` de catálogos y `POST /api/catalogs/publish` responden `503 STORAGE_CAPACITY_EXCEEDED` o `STORAGE_CAPACITY_UNAVAILABLE` **sin cobrar ni consumir permisos**. Es comportamiento esperado, no un fallo genérico.

## Gate de Redis (Upstash free tier)

Upstash Free incluye 500.000 comandos/mes, 250 MB y 10 GB/mes. Al agotar los comandos la base deja de servir y un pago podría quedar sin verificar, sin permiso o sin descarga. El backend deja de vender antes de llegar al límite.

- `usable = REDIS_FREE_TIER_COMMANDS - REDIS_COMMAND_SAFETY_MARGIN` ⇒ por defecto `500.000 - 50.000 = 450.000` comandos.
- `POST /api/payments/create` exige `used + REDIS_ORDER_COMMAND_RESERVE <= usable` antes de guardar la orden o crear la factura. `REDIS_ORDER_COMMAND_RESERVE` es 60 por defecto.
- La medición usa la Developer API de Upstash con una API key read-only. No consume comandos de Redis y nunca se expone al frontend ni a los logs.
- Si la API o el `PING` fallan, el gate falla cerrado con `503 REDIS_CAPACITY_UNAVAILABLE`. Si no queda presupuesto, responde `503 REDIS_CAPACITY_EXCEEDED`. Ambos llevan `Retry-After` y no crean factura.
- Un replay con `Idempotency-Key` devuelve la factura cacheada sin volver a pasar por el gate: la factura ya existe y el cobro pudo haberse iniciado.
- `GET /api/health` expone `checks.redis.capacity` con `status` (`ok | warning | blocked | unknown`), comandos usados/usables/restantes, reserva y consumo de bandwidth/storage. `blocked` y `unknown` degradan health; `warning` no.
- Las entregas ya pagadas se leen de R2 en modo degradado si Redis falla tras agotar los reintentos transitorios. La marca de un solo uso usa un claim único y `SET NX GET`; el token HMAC sigue siendo obligatorio. `verify` y `consume` responden `503 SERVICE_UNAVAILABLE` con `Retry-After` si Redis no está disponible; nunca habilitan cupo ilimitado.
- No compartas la base Upstash con otros proyectos: el free tier es por cuenta y el gate no mide ese uso externo.

### Despliegue

1. Crea Redis Free en Upstash en una región cercana y usa TLS (`rediss://`).
2. Crea una API key read-only en Account → Developer API.
3. Configura `REDIS_URL`, `UPSTASH_EMAIL`, `UPSTASH_API_KEY` y `UPSTASH_DATABASE_ID`.
4. Mantén los defaults o ajusta margen y reserva según el consumo real.
5. Ejecuta `pnpm build && pnpm test && pnpm test:e2e`.
6. Verifica `GET /api/health` → `checks.redis.capacity.status = ok`.
7. Alerta si el health global está `degraded` o si `capacity` es `warning | blocked | unknown`.
8. Si está `blocked`, las ventas se detienen y las entregas pagadas siguen; espera el reset mensual o decide un upgrade (fuera de alcance).

## Entregas efímeras cifradas

Dentro de QvaPay el contenedor no permite descargas (`<a download>` con blob queda bloqueado por el sandbox). Para entregar PDF, PNG, SVG o JSON sin pedir permisos adicionales:

1. El frontend cifra el archivo en el navegador con **AES-256-GCM**. La clave y el IV se generan en el cliente y **nunca llegan al backend**.
2. Sube solo el ciphertext a `POST /api/deliveries` como `application/octet-stream` (máximo 5 MiB, el mismo body limit global).
3. El backend guarda el objeto bajo `deliveries/<id>`, con TTL de 600 s, y devuelve `{ id, token, expiresAt }`. El token es un HMAC-SHA256 de `PERMISSION_SECRET` sobre `delivery:<id>`.
4. El frontend construye una URL corta al visor estático (`/viewer.html#i=…&t=…&k=…&v=…&n=…&m=…`) y la abre con `QvaPay.openLink`. **El fragmento no se envía al servidor**; el visor lo limpia con `history.replaceState`.
5. El visor descarga el ciphertext con `x-delivery-token`, lo descifra en el navegador del sistema y ofrece la descarga real.

Reglas de seguridad y capacidad:

- La clave, el IV y el contenido en claro no se registran ni se almacenan en Redis o R2. R2 solo contiene ciphertext efímero; Redis solo la marca `delivery:used:<id>` (TTL) para el consumo único.
- La lectura es de un solo uso con un claim único y `SET NX GET` en Redis. Tras leerla, el objeto se borra de R2. Si Redis falla tras los reintentos, la entrega ya existente se sirve en modo degradado; si R2 falla, se libera el claim y se responde `503 SERVICE_UNAVAILABLE`. Si la metadata no declara expiración, se trata como caducada (`410`) y se borra.
- Cuota propia de entregas: 500 MB (`DELIVERY_STORAGE_QUOTA_BYTES`) y 1.000 objetos. Si no cabe o no se puede medir, `503 STORAGE_CAPACITY_EXCEEDED`/`STORAGE_CAPACITY_UNAVAILABLE` **sin escribir nada**.
- Configura un lifecycle de R2 para `deliveries/` (por ejemplo, 1 día) que borre huérfanos si el visor nunca se abre. No sustituye al borrado tras lectura.
- `TRUST_PROXY=true` en Render para que el throttling use la IP real. La subida está limitada a `THROTTLE_DELIVERY_LIMIT` (10 por minuto por defecto).
- `CORS_ORIGINS` debe incluir el origen del visor; `x-delivery-token` ya está en `allowedHeaders` y el visor usa `credentials: omit` (no hay cookies).
- Fuera de QvaPay el frontend mantiene la descarga directa con blob; este flujo solo se activa cuando existe el SDK de QvaPay.

## Observabilidad y seguridad

- Logs JSON por línea con `requestId`, nivel, evento y duración. `LOG_LEVEL` controla el detalle.
- Nunca se registran cuerpos, `Authorization`, `x-qvapay-signature`, JWT, `contactWhatsapp`, `PaidBy`, `transaction_uuid`, IPs ni data URIs.
- CORS solo con orígenes configurados; cabeceras permitidas `Content-Type`, `Authorization`, `Idempotency-Key`, `x-delivery-token`; expuestas `x-request-id` y `Retry-After`.
- Body limit explícito de 5 MiB y `rawBody: true` para verificar la firma del webhook. El parser `application/octet-stream` solo se usa en entregas.
- Throttling global y por endpoint (`create`, `verify`, `publish`, `delivery`); health y webhook quedan exentos.
- Las entregas no guardan plaintext, clave, IV, token ni nombre de archivo en logs. El token solo se compara con `timingSafeEqual` y nunca se persiste.
- El permiso de catálogo se consume una sola vez: el mismo `jti` + mismo catálogo devuelve el mismo enlace; otro catálogo devuelve `409 PERMISSION_ALREADY_USED`.
- Los adaptadores en memoria y el fake de QvaPay solo existen en desarrollo/test; nunca se registran en producción.

## Decisiones de diseño

- **Sin ORM ni base de datos relacional.** Redis cubre el estado transitorio con TTL, locks e idempotencia; no hay PII ni historial que custodiar.
- **Snapshot de la orden.** Un cambio de precio o la retirada de un producto entre `create` y `verify` no invalida un pago ya iniciado.
- **El pago tardío gana.** Una confirmación `paid` sobre `cancelled`, `failed` o `expired` emite permiso; nunca se cobra sin derecho.
- **Fail closed en capacidad.** Si `ListObjectsV2` falla, no se crean facturas de catálogo ni se publica. Un fallo de medición nunca se interpreta como espacio disponible.
- **Secretos propios en producción.** El arranque exige un `PERMISSION_SECRET` generado y rechaza el valor de ejemplo, con la misma filosofía `fail closed` que los gates de capacidad.
- **Errores como contrato.** Códigos estables y mensajes públicos en español; el detalle interno se queda en logs saneados.
- **Puertos pequeños.** Redis, R2 y QvaPay se pueden sustituir en tests sin tocar la lógica de negocio.

## Estado del proyecto

Fases backend 1, 3 y 5 implementadas: configuración, errores/logging, health, productos, pagos con QvaPay, permisos, catálogos, entregas efímeras cifradas, gate de capacidad de Redis/Upstash y operación del free tier de R2. El frontend React vive en otro repositorio y es dueño de la calculadora, los PDF/QR, el cifrado AES-GCM, el visor de descargas, los datos locales y `sessionStorage`.

Documentación interactiva de la API: `GET /api/docs` con `SWAGGER_ENABLED=true`.
