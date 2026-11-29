# Agente MCP de Billetera Virtual

El servicio ofrece `GET /health` y MCP Streamable HTTP en `/mcp`. Para probar las herramientas financieras localmente con datos ficticios, usa Node.js 22 y ejecuta estos comandos en PowerShell.

```powershell
npm.cmd ci
npm.cmd run build
$env:NODE_ENV = 'development'
$env:FINANCIAL_DATA_MODE = 'mock'
$env:FINANCIAL_MOCK_ACCOUNT_ID = 'demo-account'
npm.cmd start
```

Con la configuración predeterminada, las consultas financieras están deshabilitadas. En modo `mock`, `FINANCIAL_MOCK_ACCOUNT_ID` selecciona una cuenta ficticia para todo el proceso. Las opciones son `demo-account` (predeterminada), `demo-empty` y `demo-negative`. El modo `mock` solo se admite con `NODE_ENV=development` o `NODE_ENV=test`.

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

El BFF deberá autenticar al usuario y transmitir su identidad y el alcance de cuenta mediante una credencial interna verificable. El servicio MCP deberá verificar esa credencial y autorizar la cuenta por solicitud antes de generar el contexto financiero. Los argumentos y cabeceras de cuenta enviados libremente por el cliente carecen de autoridad. El servidor actual solo construye un contexto financiero a partir de la cuenta ficticia configurada.

El contrato interno mínimo para transacciones es `FinancialDataSource.listMovements(accountId)` con un `accountId` derivado del contexto autorizado. El adaptador deberá entregar los movimientos contabilizados de esa cuenta, con fecha civil de Santiago, tipo `income` o `expense`, monto CLP entero positivo y categoría en cada gasto. Un resultado vacío representa una cuenta autorizada sin movimientos. Los fallos de autorización o del proveedor deben llegar como errores. El adaptador declarará `origin: 'real'` cuando se habilite esa integración. Esta fase bloquea ese origen antes de consultar el proveedor. El contrato de red y la paginación se acordarán con el equipo de transacciones.
