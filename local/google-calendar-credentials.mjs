import { createPrivateKey, sign } from "node:crypto";

export const googleTokenURL = "https://oauth2.googleapis.com/token";
export const googleEventScope = "https://www.googleapis.com/auth/calendar.events";
const invalid = (message) => Object.assign(new Error(message), { status: 400 });

export function readCalendarCredentials(value, calendarId) {
  if (value?.type === "service_account") {
    const { client_email: clientEmail, private_key: privateKey, private_key_id: keyId } = value;
    const calendar = calendarId || value.calendar_id;
    if (typeof calendar !== "string" || calendar.length > 512 || !/^[\w.+-]+@[\w.-]+$/.test(calendar)) {
      throw invalid("Enter the full Calendar ID from Integrate calendar in Google Calendar settings.");
    }
    if (typeof clientEmail !== "string" || clientEmail.length > 320 || !/^[a-z0-9-]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(clientEmail) ||
        typeof privateKey !== "string" || privateKey.length > 8192 ||
        (keyId !== undefined && (typeof keyId !== "string" || !/^[a-f0-9]{1,128}$/i.test(keyId)))) {
      throw invalid("Choose the JSON key downloaded for your Google service account.");
    }
    try {
      if (!/^-----BEGIN PRIVATE KEY-----\r?\n/.test(privateKey)) throw new Error();
      const key = createPrivateKey(privateKey);
      if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength < 2048) throw new Error();
    } catch {
      throw invalid("The Google service-account JSON needs a valid RSA private key.");
    }
    return { credentialType: "service_account", clientEmail, privateKey, keyId, calendarId: calendar };
  }

  if (value?.type === "authorized_user") {
    const { client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken } = value;
    if (typeof clientId !== "string" || clientId.length > 255 || !/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId) ||
        typeof clientSecret !== "string" || !/^[\w-]{1,250}$/.test(clientSecret) ||
        typeof refreshToken !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(refreshToken)) {
      throw invalid("Choose an authorized-user JSON with a Google OAuth client and refresh token.");
    }
    return { credentialType: "authorized_user", clientId, clientSecret, refreshToken };
  }

  if (value?.installed || value?.web) {
    throw invalid("This OAuth client JSON identifies the app. Upload a Google service-account key or an already-authorized user JSON to sync tasks.");
  }
  throw invalid("Choose a Google service-account key or an already-authorized user JSON.");
}

export function serviceAccountTokenRequest({ clientEmail, privateKey, keyId }) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", typ: "JWT", ...(keyId ? { kid: keyId } : {}) });
  const claims = encode({ iss: clientEmail, scope: googleEventScope, aud: googleTokenURL, iat: now, exp: now + 3600 });
  const message = header + "." + claims;
  const signature = sign("RSA-SHA256", Buffer.from(message), privateKey);
  return new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: message + "." + signature.toString("base64url"),
  });
}
