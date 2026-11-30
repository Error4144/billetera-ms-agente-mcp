import { readAgentSettings, SettingsError } from './config/settings.js'
import { createHttpServer } from './http/server.js'

try {
  const settings = readAgentSettings(process.env)
  if (process.argv.includes('--check-config')) {
    console.info('[ms-agente-mcp] Configuración válida')
  } else {
    const server = createHttpServer(settings)
    server.on('error', () => {
      console.error('[ms-agente-mcp] Error en el servidor HTTP')
      process.exitCode = 1
    })
    server.listen(settings.port, settings.host, () => {
      console.info('[ms-agente-mcp] %s disponible en el puerto %d', settings.tls ? 'HTTPS interno' : 'HTTP', settings.port)
    })

    const shutdown = () => server.close()
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  }
} catch (error) {
  console.error('[ms-agente-mcp] %s', error instanceof SettingsError ? error.message : 'Error al iniciar')
  process.exitCode = 1
}
