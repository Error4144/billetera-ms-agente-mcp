# Agente MCP de Billetera Virtual

El servicio ofrece `GET /health` y MCP Streamable HTTP en `/mcp`. Para probar las herramientas financieras localmente con datos ficticios, usa Node.js 22 y ejecuta estos comandos en PowerShell.

```powershell
npm.cmd ci
npm.cmd run build
$env:NODE_ENV = 'development'
$env:FINANCIAL_DATA_MODE = 'mock'
$env:FINANCIAL_MOCK_ACCOUNT_ID = 'demo-account'
$env:LLM_PROVIDER = 'mock'
npm.cmd start
```

Con la configuración predeterminada, las consultas financieras están deshabilitadas. En modo `mock`, `FINANCIAL_MOCK_ACCOUNT_ID` selecciona una cuenta ficticia para todo el proceso. Las opciones son `demo-account` (predeterminada), `demo-empty` y `demo-negative`. El modo `mock` solo se admite con `NODE_ENV=development` o `NODE_ENV=test`.

## Consultas REST

`POST /agent/query` recibe `application/json` y un único campo obligatorio `question` de 1 a 1000 caracteres después de quitar espacios en los extremos. El servidor admite hasta 8 KiB y cuatro consultas simultáneas por proceso. Las consultas de resumen requieren dos fechas civiles en formato `AAAA-MM-DD`, en orden cronológico. Las solicitudes deben usar un `Host` permitido y llegar sin `Origin`.

```powershell
Invoke-RestMethod http://127.0.0.1:3000/agent/query -Method Post -ContentType 'application/json' -Body '{"question":"¿Cuánto dinero tengo disponible?"}'
Invoke-RestMethod http://127.0.0.1:3000/agent/query -Method Post -ContentType 'application/json' -Body '{"question":"Resume mis ingresos y gastos del 2026-11-01 al 2026-11-30."}'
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
| `403` | `Host` u `Origin` no permitido, selección externa de cuenta o datos financieros sin acceso habilitado. |
| `405`, `429` | Método distinto de `POST` o límite simultáneo alcanzado. |
| `502` | Respuesta del modelo o MCP inválida, herramienta o argumentos fuera del contrato, o límite de ejecución superado. |
| `503`, `504` | Proveedor sin configurar o no disponible, o tiempo límite excedido. |

El cliente oficial MCP usa el transporte oficial en memoria para inicializar, descubrir y llamar a las herramientas registradas por el servidor. El modelo recibe vocabulario financiero filtrado, fechas y los resultados agregados pertinentes. El servidor limita cada consulta a una herramienta de solo lectura y dos turnos del modelo, sin reintentos. El modelo puede elegir una apertura de una lista corta y el servidor construye las cifras directamente a partir del resultado MCP validado.

## Proveedor LLM y Docker

| Variable | Uso |
| --- | --- |
| `LLM_PROVIDER` | `disabled` por defecto, `mock` para desarrollo y pruebas u `openai` para Chat Completions compatible. |
| `LLM_API_KEY` | Credencial requerida para `openai`. Inyéctala en el entorno del proceso. |
| `LLM_BASE_URL` | URL base HTTPS, por defecto `https://api.openai.com/v1`. El servidor agrega `/chat/completions`. |
| `LLM_MODEL` | Modelo compatible con llamadas a funciones de Chat Completions, requerido para `openai`. |
| `LLM_TIMEOUT_MS` | Plazo total de MCP y del proveedor, de 100 a 30000 milisegundos. Predeterminado `8000`. |

Ambos modos simulados exigen `NODE_ENV=development` o `NODE_ENV=test`. Para probar en Docker, publica el puerto en loopback y activa ambos modos de forma explícita.

```powershell
docker build -t billetera-ms-agente-mcp:local .
docker run --rm -p 127.0.0.1:3000:3000 -e NODE_ENV=development -e FINANCIAL_DATA_MODE=mock -e LLM_PROVIDER=mock billetera-ms-agente-mcp:local
```

La suite con cobertura se ejecuta con `npm.cmd run test:coverage`. El adaptador OpenAI se prueba con un transporte HTTP inyectado en la suite. Un entorno de desarrollo con una credencial autorizada puede verificar el proveedor externo usando únicamente el adaptador financiero ficticio.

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

El BFF deberá autenticar al usuario y transmitir su identidad y el alcance de cuenta mediante una credencial interna verificable. El agente deberá verificar esa credencial y autorizar la cuenta en cada solicitud REST o MCP antes de generar el contexto financiero. Los argumentos y cabeceras de cuenta enviados libremente por el cliente carecen de autoridad. El servidor actual construye el contexto financiero exclusivamente a partir de la cuenta ficticia configurada. Hasta integrar ese contrato, el endpoint REST deniega el acceso financiero cuando el modo de datos simulados está deshabilitado.

El contrato interno mínimo para transacciones es `FinancialDataSource.listMovements(accountId)` con un `accountId` derivado del contexto autorizado. El adaptador deberá entregar los movimientos contabilizados de esa cuenta, con fecha civil de Santiago, tipo `income` o `expense`, monto CLP entero positivo y categoría en cada gasto. Un resultado vacío representa una cuenta autorizada sin movimientos. Los fallos de autorización o del proveedor deben llegar como errores. El adaptador declarará `origin: 'real'` cuando se habilite esa integración. Esta fase bloquea ese origen antes de consultar el proveedor. El contrato de red y la paginación se acordarán con el equipo de transacciones.
