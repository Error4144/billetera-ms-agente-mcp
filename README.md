# Agente MCP de Billetera Virtual

El agente de Billetera Virtual responde consultas de saldo y resumen en CLP. Expone `POST /agent/query` para el futuro BFF GraphQL, `GET /health` para diagnóstico y `/mcp` mediante Streamable HTTP para clientes MCP.

## Arquitectura y alcance

- El servidor HTTP nativo de Node enruta REST y MCP. La verificación JWT, cuando está habilitada, vincula la cuenta al contexto de cada solicitud.
- El agente REST valida la intención propuesta por el LLM y ejecuta una herramienta a través del cliente oficial MCP con transporte en memoria. El mismo servidor MCP registra las herramientas del endpoint `/mcp`. Los servicios financieros calculan los agregados a través de `FinancialDataSource` y el servidor usa esos valores para redactar las cifras.
- Los adaptadores actuales son una fuente financiera ficticia, un LLM determinista de desarrollo y un cliente compatible con OpenAI Chat Completions. La implementación usa Node.js 22, TypeScript, SDK MCP, Zod, `jose`, el ejecutor de pruebas de Node y Docker multietapa.

| Estado | Capacidades |
| --- | --- |
| Implementado y verificado | REST y MCP, diagnóstico, saldo y resumen con datos ficticios, consultas con Gemini 3.1 Flash-Lite y con el proveedor simulado, validación JWT con claves efímeras y aislamiento de cuentas. |
| Implementado, pendiente de integración externa | Flujo completo con OpenAI, cuya compatibilidad se cubre con respuestas HTTP controladas. Verificador JWT del agente, pendiente de integración con el BFF que emitirá la credencial. |
| Contratos propuestos | Perfil JWT interno para el BFF y contrato de lectura de movimientos para MS Transacciones. |
| Fuera del MVP | Escritura de transacciones, almacenamiento propio, memoria conversacional, OAuth completo y despliegue continuo o Kubernetes independiente. |

## Instalación y ejecución local

Usa Node.js 22.12 o superior. Estos comandos de PowerShell arrancan el servicio con datos ficticios. En Bash, usa `npm` y `export` para las variables de entorno.

```powershell
npm.cmd ci
npm.cmd run build
$env:NODE_ENV = 'development'
$env:FINANCIAL_DATA_MODE = 'mock'
$env:FINANCIAL_MOCK_ACCOUNT_ID = 'demo-account'
$env:LLM_PROVIDER = 'mock'
$env:INTERNAL_AUTH_MODE = 'off'
npm.cmd start
```

Con la configuración predeterminada, las consultas financieras están deshabilitadas. En modo `mock` con `INTERNAL_AUTH_MODE=off`, `FINANCIAL_MOCK_ACCOUNT_ID` selecciona una cuenta ficticia local. Las opciones son `demo-account` (predeterminada), `demo-empty` y `demo-negative`. Con JWT, cada solicitud selecciona su cuenta mediante el claim firmado `account_id`. El modo `mock` solo se admite con `NODE_ENV=development` o `NODE_ENV=test`.

## Consultas REST

`POST /agent/query` recibe `application/json` y un único campo obligatorio `question` de 1 a 1000 caracteres después de quitar espacios en los extremos. El servidor admite hasta 8 KiB y cuatro consultas simultáneas por proceso. Las consultas de resumen requieren dos fechas civiles en formato `AAAA-MM-DD`, en orden cronológico. Las solicitudes deben usar un `Host` permitido y llegar sin `Origin`.

`GET /health` devuelve `200` y `{ "status": "ok", "service": "ms-agente-mcp" }`. Mide que el proceso HTTP responda. La disponibilidad del LLM y de la fuente financiera se comprueba al usar la ruta correspondiente.

```powershell
Invoke-RestMethod http://127.0.0.1:3000/agent/query -Method Post -ContentType 'application/json; charset=utf-8' -Body '{"question":"¿Cuánto dinero tengo disponible?"}'
Invoke-RestMethod http://127.0.0.1:3000/agent/query -Method Post -ContentType 'application/json; charset=utf-8' -Body '{"question":"Resume mis ingresos y gastos del 2026-11-01 al 2026-11-30."}'
```

Una respuesta de saldo con ambos adaptadores simulados tiene esta forma.

```json
{
  "answer": "Aquí tienes los datos de tu billetera. Saldo disponible: 10.000 CLP. Ingresos: 20.000 CLP. Gastos: 10.000 CLP. Datos simulados.",
  "source": "simulated",
  "toolsUsed": ["get_balance"],
  "currency": "CLP",
  "llmSource": "simulated"
}
```

`llmSource` identifica el proveedor utilizado (`simulated` o `real`). Una consulta sin información devuelve `200` con una explicación, `source: null` y `toolsUsed: []`. Los errores devuelven `{ "error": { "code": "...", "message": "..." } }`.

| HTTP | Motivo |
| --- | --- |
| `400`, `413`, `415` | JSON o pregunta inválidos, cuerpo demasiado grande o tipo de contenido incorrecto. |
| `401` | JWT interno ausente o inválido cuando `INTERNAL_AUTH_MODE=jwt`. |
| `403` | `Host` u `Origin` no permitido, selección externa de cuenta o datos financieros sin acceso habilitado. |
| `405`, `429` | Método distinto de `POST` o límite simultáneo alcanzado. |
| `502` | Respuesta del modelo o MCP inválida, herramienta o argumentos fuera del contrato, o límite de ejecución superado. |
| `503`, `504` | Proveedor sin configurar o no disponible, o tiempo límite excedido. |

El cliente oficial MCP usa el transporte oficial en memoria para inicializar, descubrir y llamar a las herramientas registradas con la cuenta autorizada para esa solicitud. El modelo recibe vocabulario financiero filtrado, fechas y resultados agregados. El servidor limita cada consulta a una herramienta de solo lectura y dos turnos del modelo, sin reintentos. También limita la respuesta del proveedor a 64 KiB. El modelo puede elegir una apertura de una lista corta y el servidor construye las cifras directamente a partir del resultado MCP validado.

## Proveedor LLM y Docker

| Variable | Uso |
| --- | --- |
| `LLM_PROVIDER` | `disabled` por defecto, `mock` para desarrollo y pruebas u `openai` para Chat Completions compatible. |
| `LLM_API_KEY` | Credencial requerida para `openai`. Inyéctala en el entorno del proceso. |
| `LLM_BASE_URL` | URL base HTTPS, por defecto `https://api.openai.com/v1`. El servidor agrega `/chat/completions`. |
| `LLM_MODEL` | Modelo compatible con llamadas a funciones de Chat Completions, requerido para `openai`. |
| `LLM_TIMEOUT_MS` | Plazo total de MCP y del proveedor, de 100 a 30000 milisegundos. Predeterminado `8000`. |

### Demostración recomendada con Google Gemini

Gemini 3.1 Flash-Lite es la opción recomendada para demostrar el MVP con un proveedor real y datos ficticios. Para usarlo desde el adaptador Chat Completions, configura estas variables en `.env` y guarda allí la clave de Gemini en `LLM_API_KEY`. `npm start` carga ese archivo explícitamente. Git y el contexto de construcción Docker excluyen `.env`.

```dotenv
NODE_ENV=development
FINANCIAL_DATA_MODE=mock
LLM_PROVIDER=openai
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=gemini-3.1-flash-lite
LLM_TIMEOUT_MS=30000
```

La URL se normaliza antes de agregar `/chat/completions`. Para Gemini, el adaptador omite `store`, reenvía la *thought signature* opaca con la llamada de herramienta y asocia el resultado al mismo ID. La firma permanece en el intercambio con Gemini. La respuesta REST conserva `llmSource: "real"` para Gemini y `source: "simulated"` para las cifras ficticias. `LLM_PROVIDER=mock` usa un proveedor local determinista y devuelve `llmSource: "simulated"`. [Compatibilidad con OpenAI en Gemini](https://ai.google.dev/gemini-api/docs/openai)

Para una demostración gratuita, comprueba que el proyecto de la clave figure como **Free tier** en Google AI Studio y tenga cuota disponible para este modelo. Cada consulta con herramienta puede usar dos solicitudes. Si el proyecto agota la cuota y Google responde `429`, detén las pruebas externas y revisa los límites del proyecto en AI Studio. [Nivel gratuito de Gemini 3.1 Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite)

### Docker

Ambos modos simulados exigen `NODE_ENV=development` o `NODE_ENV=test`. Para probar en Docker, publica el puerto en loopback y activa ambos modos de forma explícita.

```powershell
docker build -t billetera-ms-agente-mcp:local .
docker run --rm -p 127.0.0.1:3000:3000 -e NODE_ENV=development -e FINANCIAL_DATA_MODE=mock -e LLM_PROVIDER=mock billetera-ms-agente-mcp:local
```

## Pruebas y demostración en Docker

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:coverage
node --env-file=.env.example dist/main.js --check-config
npm.cmd audit
```

Para ejecutar toda la demostración en un contenedor con JWT y adaptadores simulados, usa la siguiente prueba de integración. No requiere API key. Genera una clave ES256 efímera en memoria, configura solo la clave pública dentro del contenedor y lo elimina al terminar. Requiere que el motor Docker esté disponible.

```powershell
npm.cmd ci
npm.cmd run build
docker build -t billetera-ms-agente-mcp:local .
$env:MCP_AUTH_DEMO_IMAGE = 'billetera-ms-agente-mcp:local'
node --test --test-name-pattern='credencial interna válida vincula' test/internal-auth.integration.test.cjs
Remove-Item Env:MCP_AUTH_DEMO_IMAGE
```

La prueba arranca la imagen en un puerto de loopback y muestra `GET /health` con `200`, `401` en REST y MCP sin JWT y dos respuestas REST simultáneas con saldos ficticios de `-3.000 CLP` y `10.000 CLP`. También muestra el descubrimiento con el cliente oficial de MCP y los resultados de `diagnostico`, `get_balance` y `get_financial_summary`.

GitHub Actions ejecuta instalación reproducible, typecheck, pruebas, cobertura mínima de líneas del 60 %, validación de `.env.example`, construcción de la imagen y pruebas Docker de producción y desarrollo. Es integración continua. La publicación de la imagen y su despliegue quedan a cargo de la infraestructura compartida.

Para esa infraestructura, configura el puerto interno `3000`, la comprobación `GET /health`, los hosts de servicio en `MCP_ALLOWED_HOSTS` y el transporte interno con TLS. Conserva `NODE_ENV=production` y habilita el verificador JWT con los valores acordados con el BFF. Inyecta cualquier credencial LLM en tiempo de ejecución. La imagen final ejecuta como usuario `node` y contiene solo el JavaScript compilado y las dependencias de producción.

El adaptador OpenAI se prueba con respuestas HTTP controladas. Un entorno de desarrollo con una credencial autorizada puede verificar el proveedor externo usando únicamente datos ficticios. Las consultas de resumen requieren fechas explícitas y la autorización, la rotación de claves y el acceso a transacciones reales deben acordarse antes de activar datos reales.

## Contratos MCP

| Herramienta | Entrada | Campos en `structuredContent` |
| --- | --- | --- |
| `diagnostico` | `{}` | `status`, `service` |
| `get_balance` | `{}` | `currency`, `source`, `totalIncomeClp`, `totalExpensesClp`, `availableBalanceClp` |
| `get_financial_summary` | `{ "startDate": "2026-11-01", "endDate": "2026-11-30" }` | `startDate`, `endDate`, `currency`, `source`, `totalIncomeClp`, `totalExpensesClp`, `periodBalanceClp`, `movementCount`, `expensesByCategory` |

- `currency` es `CLP`. `source` identifica el origen. Esta fase devuelve `simulated` y reserva `real` para una integración autorizada. Todos los montos son enteros seguros de pesos chilenos. El servicio calcula ambos balances restando gastos a ingresos. El saldo global usa todos los movimientos entregados para esa cuenta. El saldo del período usa solo los movimientos incluidos en las fechas solicitadas.
- Los dos límites del período son inclusivos y se expresan como fechas civiles válidas `YYYY-MM-DD` de `America/Santiago`. Una consulta puede cubrir un solo día. El servicio compara fechas civiles sin convertirlas a UTC ni depender de la zona horaria del proceso. Un futuro adaptador que reciba instantes deberá convertirlos a la fecha civil de Santiago antes de entregarlos.
- `expensesByCategory` contiene objetos `{ category, amountClp }`. Cada categoría suma solo gastos del período. Una cuenta o período sin movimientos devuelve totales y conteo en cero, con la lista de gastos vacía.
- Se rechazan los campos adicionales y las fechas inválidas o invertidas. Si las consultas están deshabilitadas o falla el proveedor, MCP devuelve `isError: true` y texto genérico. Los consumidores deben usar los valores calculados por la herramienta y tratar un error como ausencia de datos.

## Integración futura con el BFF y transacciones

### BFF GraphQL y autenticación interna propuesta

**Pendiente de aprobación por el responsable del BFF.** El agente ya implementa la verificación del perfil propuesto. El BFF deberá autenticar al usuario y comprobar su permiso sobre la cuenta antes de firmar una credencial de servicio separada de la credencial pública del usuario. El agente confía en esa comprobación solo después de validar el JWT. Los identificadores que lleguen en el cuerpo, una cabecera arbitraria, la pregunta o los argumentos de una herramienta carecen de autoridad.

| Elemento | Perfil propuesto |
| --- | --- |
| Transporte | `Authorization: Bearer <JWT_INTERNO>` sobre una conexión interna protegida con TLS. |
| Cabecera JWT | `alg: ES256` y `typ: wallet-internal+jwt`. El BFF conserva la clave privada P-256. El agente verifica con una clave pública configurada por despliegue. |
| Destinatario | `iss` y `aud` coinciden con la configuración del servicio. `aud` debe ser una sola cadena. |
| Identidad y permiso | `sub` identifica al usuario autenticado, `account_id` la cuenta autorizada y `scope` vale `wallet:read`. Los dos identificadores son opacos y admiten hasta 128 caracteres ASCII (`A–Z`, `a–z`, dígitos, `.`, `_`, `:`, `-`), comenzando por letra o dígito. |
| Vigencia | `iat` y `exp` son segundos Unix enteros. Vigencia máxima de 300 segundos. Se comprueban la expiración, la emisión y `nbf` cuando está presente. El encabezado de autorización admite hasta 4096 caracteres. |

Con `INTERNAL_AUTH_MODE=jwt`, `POST /agent/query` y cada solicitud HTTP a `/mcp` requieren el JWT, incluso para inicializar o descubrir herramientas. Una credencial inválida devuelve `401` y `WWW-Authenticate: Bearer realm="wallet-internal"`. Una cuenta sin acceso disponible devuelve `403` en REST. `GET /health` sigue disponible sin credencial. Los cuerpos y respuestas REST mantienen el contrato de la sección anterior.

La URL local es `http://127.0.0.1:3000`. Para la integración, el BFF configurará la URL interna acordada y su hostname deberá estar en `MCP_ALLOWED_HOSTS`. Ejemplo de llamada desde el BFF con el token interno ya emitido.

```typescript
const response = await fetch(new URL('/agent/query', agentBaseUrl), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${internalJwt}` },
  body: JSON.stringify({ question: '¿Cuánto dinero tengo disponible?' }),
})
```

| Variable | Uso |
| --- | --- |
| `HTTP_HOST`, `HTTP_PORT` | Dirección y puerto de escucha. Localmente `127.0.0.1:3000`. |
| `MCP_ALLOWED_HOSTS` | Hosts admitidos para REST y MCP, separados por comas y sin esquema ni puerto. |
| `INTERNAL_AUTH_MODE` | `off` por defecto, o `jwt` para exigir la credencial interna. |
| `INTERNAL_JWT_ISSUER`, `INTERNAL_JWT_AUDIENCE` | Valores exactos a acordar con el BFF. Ambos obligatorios en modo `jwt`. |
| `INTERNAL_JWT_PUBLIC_KEY` | PEM SPKI de la clave pública P-256. Acepta saltos de línea reales o `\n` literales. Obligatoria en modo `jwt`. |
| `FINANCIAL_DATA_MODE`, `FINANCIAL_MOCK_ACCOUNT_ID` | `disabled` por defecto. En modo `mock` sin JWT, selecciona la cuenta ficticia local. |

En desarrollo se puede ejecutar el servicio en loopback con ambos adaptadores simulados y autenticación apagada. Las pruebas de JWT emplean claves e identidades generadas para el proceso de pruebas. Un LLM externo con datos simulados exige loopback o JWT. En producción se rechazan ambos adaptadores simulados. Sin configuración adicional, producción conserva el diagnóstico y mantiene bloqueadas las consultas financieras. La habilitación de datos reales depende del contrato de identidad, la configuración de TLS y el adaptador de transacciones. La rotación de clave y los límites distribuidos se acordarán al integrar el BFF.

### MS Transacciones

El punto de extensión es `FinancialDataSource.listMovements(accountId)`. Cuando exista un contrato de red confirmado, el servidor deberá construir el adaptador con la identidad verificada y pasarle únicamente la cuenta autorizada para esa solicitud. El servicio de transacciones deberá verificar la identidad de servicio y el alcance de cuenta acordado. El adaptador se declarará `origin: 'real'` cuando la integración esté aprobada. Por ahora el agente bloquea ese origen antes de consultar la fuente.

| Campo o condición | Requisito del contrato por acordar |
| --- | --- |
| Identidad y cuenta | Identidad autenticada y una cuenta autorizada vinculadas al contexto interno. |
| Identificador | ID de movimiento estable y único dentro de la cuenta para deduplicar resultados paginados. |
| Fecha | Fecha de contabilización o instante con zona horaria. El adaptador lo normalizará a la fecha civil de `America/Santiago`. |
| Tipo y monto | `income` o `expense` y monto positivo en pesos CLP enteros seguros. |
| Categoría | Identificador de categoría para cada gasto. Para el LLM se emplearán categorías aprobadas. |
| Estado | Solo movimientos contabilizados contribuyen a los totales. El adaptador filtra otros estados antes de entregar la lista al dominio. |
| Paginación | Si hace falta, cursor opaco y orden estable. El adaptador reúne las páginas de una vista coherente y deduplica por ID. Una página fallida invalida toda la consulta. |
| Errores | Una cuenta autorizada sin movimientos devuelve una colección vacía. Acceso denegado, indisponibilidad y respuesta inválida se propagan como errores, con plazo acotado y sin exponer detalles internos. |

El transporte de transacciones, sus endpoints y el método de delegación quedan por confirmar con el equipo responsable.
