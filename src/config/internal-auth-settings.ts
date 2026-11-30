import { createPublicKey, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { SettingsError } from './llm-settings.js'

export type InternalAuthSettings = { mode: 'off' } | {
  mode: 'jwt'
  issuer: string
  audience: string
  publicKey: KeyObject
}

export function readInternalAuthSettings(env: NodeJS.ProcessEnv): InternalAuthSettings {
  const mode = env.INTERNAL_AUTH_MODE ?? 'off'
  if (mode === 'off') return { mode }
  if (mode !== 'jwt') throw new SettingsError('INTERNAL_AUTH_MODE debe ser off o jwt')

  const issuer = env.INTERNAL_JWT_ISSUER?.trim()
  const audience = env.INTERNAL_JWT_AUDIENCE?.trim()
  if (!issuer || !audience) {
    throw new SettingsError('INTERNAL_AUTH_MODE=jwt requiere INTERNAL_JWT_ISSUER e INTERNAL_JWT_AUDIENCE')
  }

  try {
    const pem = (env.INTERNAL_JWT_PUBLIC_KEY_FILE ? readFileSync(env.INTERNAL_JWT_PUBLIC_KEY_FILE, 'utf8')
      : env.INTERNAL_JWT_PUBLIC_KEY?.replaceAll('\\n', '\n'))?.trim()
    if (!pem || !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z\d+/=\r\n]+-----END PUBLIC KEY-----$/.test(pem)) {
      throw new Error()
    }
    const publicKey = createPublicKey(pem)
    if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error()
    }
    return { mode, issuer, audience, publicKey }
  } catch {
    throw new SettingsError('INTERNAL_JWT_PUBLIC_KEY debe contener una clave pública P-256 en formato SPKI PEM')
  }
}
