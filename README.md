<p align="center">
  <strong>MiniApp Backend</strong><br />
  Pagos verificados, permisos con caducidad, catálogos públicos y entregas efímeras
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" />
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white" />
  <img alt="NestJS" src="https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white" />
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white" />
  <img alt="Redis" src="https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white" />
  <img alt="Jest" src="https://img.shields.io/badge/Jest-30-C21325?logo=jest&logoColor=white" />
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white" />
</p>

## Descripción general

Backend HTTP para una miniApp que vende funcionalidades digitales. Construido con NestJS y Fastify, resuelve la parte difícil del producto —cobrar y desbloquear con garantías— sin base de datos relacional y sin custodiar datos personales.

El servidor es la única fuente de verdad sobre precios y permisos: confirma cada pago contra una pasarela externa, emite credenciales con caducidad y publica contenido estático en un almacenamiento privado. El estado transitorio vive en Redis con TTL, operaciones atómicas e idempotencia. Los límites del plan gratuito no se tratan como una esperanza: se miden y, si no se puede medir, se bloquea la venta antes de cobrar.

El frontend es un repositorio independiente y es dueño de la calculadora, la generación de documentos, el cifrado, los datos locales y la sesión. Este servicio solo entrega JSON y bytes.

**Estado:** núcleo backend implementado y verificado — configuración, errores y logging, health, precios autorizados, pagos, permisos, catálogos, entregas efímeras y gates de capacidad.

## Características

- **Precios del lado del servidor.** El cliente envía únicamente un identificador de producto; nunca un importe. Los importes se resuelven en el backend y no se aceptan valores arbitrarios del navegador.
- **Pago verificado en servidor.** La factura se confirma consultando la transacción real o una notificación firmada de la pasarela. El cliente nunca puede declarar que un pago fue exitoso.
- **Permisos con ámbitos y caducidad.** Credenciales firmadas con expiración individual por funcionalidad. Un permiso vigente puede contener un ámbito ya vencido y se rechaza igualmente.
- **Idempotencia de extremo a extremo.** Claves de idempotencia en la creación, verificaciones repetibles y publicaciones deterministas: un reintento devuelve el mismo resultado y un contenido distinto se rechaza.
- **Consistencia sin ORM.** Operaciones atómicas, bloqueos cortos y escrituras monotónicas: una orden pagada nunca retrocede y dos notificaciones no producen credenciales distintas.
- **Gates de capacidad con fail closed.** Presupuesto de almacenamiento y de comandos medidos antes de vender. Si la medición falla, se bloquea; un error de medición nunca se interpreta como capacidad disponible.
- **Entregas cifradas de un solo uso.** El contenido se cifra en el navegador; el backend guarda solo ciphertext temporal con expiración y lo elimina tras la primera lectura.
- **Seguridad por defecto.** Contrato de errores estable, identificador de petición en cada respuesta, CORS explícito, limitación de tasa y logs JSON sin secretos ni datos personales.
- **Puertos y adaptadores.** Los servicios externos y sus dobles en memoria cumplen el mismo contrato. Los dobles solo existen en desarrollo y pruebas; nunca se registran en producción.

## Stack

| Capa | Tecnología | Por qué |
| --- | --- | --- |
| Ejecución | Node.js >= 20.19, TypeScript (CommonJS) | Compatibilidad y despliegue sencillo |
| HTTP | NestJS 11 + Fastify 5 | Modularidad, inyección de dependencias y rendimiento |
| Estado | Redis + adaptador en memoria | TTL, atomicidad e idempotencia sin base de datos |
| Almacenamiento | Object storage compatible con S3 | Contenido privado dentro del plan gratuito |
| Pagos | API REST de una pasarela externa | Facturas y consulta de transacciones |
| Seguridad | Firmas criptográficas y permisos con caducidad | Notificaciones verificables y acceso delegado |
| Pruebas | Jest + Supertest | Unitarias y end-to-end con dobles de infraestructura |

## Estructura

```text
src/
  common/
    config/     # validación tipada del entorno
    errors/     # errores de aplicación, catálogo y filtro global
    logging/    # contexto de petición y logs JSON
    clock/      # reloj inyectable para pruebas deterministas
    http/       # limitación de tasa por ruta
    utils/      # importes y normalización de identificadores
  infrastructure/
    redis/      # puerto KeyValueStore + Redis real / memoria
    storage/    # puertos de objetos y capacidad + remoto / memoria
    gateway/    # cliente HTTP de la pasarela + contrato del doble
  modules/
    health/     # estado de servicios y capacidad
    products/   # catálogo de precios autorizados
    payments/   # facturas, verificación, notificaciones y permisos
    catalogs/   # publicación, lectura y caducidad
    deliveries/ # ciphertext efímero de consumo único
test/           # e2e, dobles y utilidades de prueba
```

## Puesta en marcha

Requisitos: Node.js >= 20.19 y pnpm. En desarrollo y pruebas no hacen falta servicios externos: se usan adaptadores en memoria cuando no están configurados.

```bash
pnpm install
cp .env.example .env
pnpm start:dev
```

El servicio queda disponible en `http://localhost:3000`. En producción, el arranque valida la configuración completa y se niega a iniciar si falta una credencial o si se fuerza el adaptador en memoria.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `pnpm start:dev` | Servidor con recarga automática |
| `pnpm build` | Comprobación de tipos y compilación a `dist/` |
| `pnpm start:prod` | Ejecuta la compilación (requiere `build` previo) |
| `pnpm lint` | ESLint tipado con corrección automática |
| `pnpm format` | Prettier |
| `pnpm test` | Pruebas unitarias |
| `pnpm test:e2e` | Pruebas end-to-end |

Un solo caso:

```bash
pnpm test -- payment.store
pnpm test:e2e -- payments.e2e-spec
```

## Configuración

La plantilla [`.env.example`](.env.example) contiene todas las variables con valores de ejemplo y comentarios genéricos. Ningún valor real vive en el repositorio.

| Grupo | Contenido |
| --- | --- |
| Servidor | Entorno, puerto y nivel de detalle de los logs |
| Seguridad | Secreto de firma (obligatorio y con longitud mínima) y tiempos de expiración |
| Pasarela de pagos | Identificador y secreto de aplicación, URL base, URL de notificación, tolerancia temporal y tiempo de espera |
| Redis | URL de conexión y prefijo de claves |
| Capacidad y resiliencia | Presupuesto de comandos, margen de seguridad, reserva por operación, reintentos y circuit breaker |
| Almacenamiento de objetos | Credenciales, bucket, controlador y URL pública base |
| Entregas | Tiempo de vida, tamaño máximo y cuota |
| HTTP | Orígenes permitidos, proxy confiable, límites de tasa y documentación interactiva |

Reglas de operación:

- La API key de medición es de solo lectura y vive únicamente en el backend.
- Las credenciales nunca se envían al cliente ni se escriben en logs.
- El arranque en producción exige la configuración completa; no hay modo degradado que permita operar sin ella.

## Calidad

Las pruebas se escriben antes del código de cada módulo. Las unitarias acompañan al código fuente y las end-to-end usan dobles de infraestructura para ejercitar el flujo completo sin servicios externos.

```bash
pnpm lint && pnpm build && pnpm test && pnpm test:e2e
```

- ESLint tipado y Prettier con una sola convención de estilo.
- `strictNullChecks` activo y compilación de producción como parte del `build`.
- Cobertura de los casos críticos: caducidad, pago cancelado o fallido, notificación inválida o duplicada, importe incorrecto, reutilización y expiración de permisos, publicación y caducidad de catálogos, consumo único, credencial inválida, entrega caducada y medición de cuota.

## Despliegue

1. Aprovisiona un Redis administrado, un bucket privado de object storage y las credenciales de la pasarela de pagos.
2. Crea una credencial de solo lectura para medir el uso del plan, si el proveedor la ofrece.
3. Copia la plantilla de entorno y completa los valores en el gestor de secretos de la plataforma, nunca en el repositorio.
4. Fija el entorno de producción: el arranque valida la configuración y falla cerrado si algo falta.
5. Ejecuta `build`, `lint`, unitarias y end-to-end antes de publicar.
6. Publica el servicio con HTTPS, orígenes CORS explícitos, cabeceras de proxy confiable y limitación de tasa.
7. Monitoriza el estado de salud y las señales de capacidad. Si una señal se bloquea, las ventas se detienen y las entregas ya pagadas siguen disponibles.

## Privacidad

- No hay registro de usuarios, perfiles, historial ni base de datos relacional.
- Redis contiene solo estado transitorio con TTL; no se guardan identificadores de pagador ni datos personales.
- El almacenamiento de objetos contiene únicamente contenido público estático y ciphertext efímero. El contenido en claro y la clave de cifrado permanecen en el cliente.
- El cliente solo recibe datos públicos y una credencial firmada con caducidad; no existe forma de emitirla sin un pago verificado en el servidor.
- Los logs no incluyen secretos, credenciales, cabeceras de firma, identificadores de transacción, direcciones IP ni contenido de archivos.
- La única información de contacto que puede publicarse es la que el vendedor decide incluir voluntariamente en su catálogo.
