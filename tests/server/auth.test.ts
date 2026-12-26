import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  SESSION_COOKIE,
  parseCookies,
  resolveUserFromRequest,
  sessionTokenFromRequest,
} from '../../server/auth'

function request(cookie?: string): IncomingMessage {
  return { headers: cookie === undefined ? {} : { cookie } } as unknown as IncomingMessage
}

describe('auth helpers', () => {
  it('parses cookies with URL-encoded values', () => {
    expect(parseCookies('a=1; wp_session=tok%2Fabc; empty=')).toEqual({
      a: '1',
      wp_session: 'tok/abc',
      empty: '',
    })
    expect(parseCookies(undefined)).toEqual({})
  })

  it('extracts the session token from the request cookie', () => {
    expect(sessionTokenFromRequest(request(`${SESSION_COOKIE}=abc123`))).toBe('abc123')
    expect(sessionTokenFromRequest(request('other=1'))).toBeNull()
    expect(sessionTokenFromRequest(request())).toBeNull()
  })

  it('returns null for anonymous requests without touching session storage', async () => {
    expect(await resolveUserFromRequest(request())).toBeNull()
  })
})
