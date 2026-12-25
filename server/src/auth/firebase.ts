import { createRemoteJWKSet, jwtVerify } from 'jose';

const GOOGLE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
);

export interface FirebaseVerifier {
  verify(idToken: string): Promise<{ uid: string }>;
}

/**
 * Verifies Firebase Auth ID tokens using Google's public JWKS (no service
 * account or Admin SDK needed). Checks signature (RS256), issuer, audience
 * (project id), expiry and the Firebase `sub`/`auth_time` claims.
 */
export function createFirebaseVerifier(projectId: string): FirebaseVerifier {
  const jwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  return {
    async verify(idToken: string): Promise<{ uid: string }> {
      const { payload } = await jwtVerify(idToken, jwks, {
        issuer: `https://securetoken.google.com/${projectId}`,
        audience: projectId,
        algorithms: ['RS256'],
      });
      const uid = payload.sub;
      if (typeof uid !== 'string' || uid.length === 0 || uid.length > 128) {
        throw new Error('Invalid Firebase token subject');
      }
      const authTime = payload.auth_time;
      const nowSeconds = Math.floor(Date.now() / 1000);
      if (typeof authTime === 'number' && authTime > nowSeconds + 60) {
        throw new Error('Firebase token auth_time is in the future');
      }
      return { uid };
    },
  };
}
