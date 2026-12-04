import jwt from "jsonwebtoken";

const CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let certsCache = null;
let certsCacheExpiresAt = 0;

async function fetchCerts() {
  if (certsCache && Date.now() < certsCacheExpiresAt) return certsCache;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new Error(`Failed to fetch Firebase certs: ${res.status}`);
  certsCache = await res.json();
  certsCacheExpiresAt = Date.now() + 60 * 60_000; // refresh hourly
  return certsCache;
}

/**
 * Verifies a Firebase Authentication ID token using Google's public certs,
 * without needing a service account. See:
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */
export async function verifyFirebaseIdToken(idToken) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not configured");

  const decodedHeader = jwt.decode(idToken, { complete: true });
  const kid = decodedHeader?.header?.kid;
  if (!kid) throw new Error("Invalid token: missing kid");

  const certs = await fetchCerts();
  const cert = certs[kid];
  if (!cert) throw new Error("Invalid token: unknown signing key");

  return jwt.verify(idToken, cert, {
    algorithms: ["RS256"],
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });
}
