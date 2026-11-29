import { jwtVerify } from 'jose'
import { z } from 'zod'
import type { InternalAuthSettings } from '../config/internal-auth-settings.js'

export type InternalIdentity = Readonly<{ subject: string; accountId: string }>

const maxTokenAgeSeconds = 300
const identifier = z.string().regex(/^[a-zA-Z\d][a-zA-Z\d._:-]{0,127}$/)
const claims = z.object({
  sub: identifier,
  account_id: identifier,
  scope: z.literal('wallet:read'),
  aud: z.string(),
  iat: z.int().positive(),
  exp: z.int().positive(),
})

export async function verifyInternalIdentity(
  authorization: string | undefined,
  settings: Extract<InternalAuthSettings, { mode: 'jwt' }>,
): Promise<InternalIdentity | undefined> {
  if (!authorization || authorization.length > 4096) return undefined
  const match = /^Bearer ([a-z\d_-]+\.[a-z\d_-]+\.[a-z\d_-]+)$/i.exec(authorization)
  if (!match) return undefined

  try {
    const { payload } = await jwtVerify(match[1], settings.publicKey, {
      algorithms: ['ES256'],
      typ: 'wallet-internal+jwt',
      issuer: settings.issuer,
      audience: settings.audience,
      maxTokenAge: maxTokenAgeSeconds,
      requiredClaims: ['sub', 'account_id', 'exp', 'scope'],
    })
    const result = claims.safeParse(payload)
    if (!result.success) return undefined

    const { sub, account_id, exp, iat } = result.data
    const lifetime = exp - iat
    if (lifetime <= 0 || lifetime > maxTokenAgeSeconds) return undefined
    return Object.freeze({ subject: sub, accountId: account_id })
  } catch {
    return undefined
  }
}
