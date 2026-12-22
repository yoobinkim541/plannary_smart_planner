//! "Sign in with Google": the client posts an ID token from Google Identity Services. It is an RS256 JWT; check its
//! signature against Google's published keys, then issuer, audience and expiry.

use std::{
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use aws_lc_rs::signature::{RSA_PKCS1_2048_8192_SHA256, RsaPublicKeyComponents};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, de::DeserializeOwned};

const CERTS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";

#[derive(Clone, Deserialize)]
struct Key {
    kid: String,
    n: String,
    e: String,
}

#[derive(Debug, Deserialize)]
pub struct Profile {
    pub sub: String,
    pub email: String,
    pub name: Option<String>,
    pub picture: Option<String>,
    iss: String,
    aud: String,
    exp: f64,
    #[serde(default)]
    email_verified: bool,
}

/// Google's signing keys, kept for as long as the response allows.
#[derive(Default)]
pub struct GoogleKeys(Mutex<Option<(Vec<Key>, Instant)>>);

impl GoogleKeys {
    pub fn verify(&self, token: &str, client_id: &str, now_ms: i64) -> Result<Profile, String> {
        verify(token, client_id, now_ms, || self.get())
    }

    fn get(&self) -> Result<Vec<Key>, String> {
        let mut cache = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((keys, expires)) = &*cache
            && Instant::now() < *expires
        {
            return Ok(keys.clone());
        }
        let (keys, max_age) = fetch_keys().map_err(|e| format!("Google certs: {e}"))?;
        *cache = Some((keys.clone(), Instant::now() + max_age));
        Ok(keys)
    }
}

fn fetch_keys() -> Result<(Vec<Key>, Duration), Box<dyn std::error::Error>> {
    #[derive(Deserialize)]
    struct Certs {
        keys: Vec<Key>,
    }
    let mut res =
        ureq::get(CERTS_URL).config().timeout_global(Some(Duration::from_secs(10))).build().call()?;
    let max_age = res
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').find_map(|d| d.trim().strip_prefix("max-age=")?.parse().ok()))
        .unwrap_or(3600);
    let certs: Certs = serde_json::from_str(&res.body_mut().read_to_string()?)?;
    Ok((certs.keys, Duration::from_secs(max_age)))
}

fn decode(part: &str) -> Result<Vec<u8>, String> {
    URL_SAFE_NO_PAD.decode(part).map_err(|_| "malformed token".into())
}

fn decode_json<T: DeserializeOwned>(part: &str) -> Result<T, String> {
    serde_json::from_slice(&decode(part)?).map_err(|_| "malformed token".into())
}

fn verify(
    token: &str,
    client_id: &str,
    now_ms: i64,
    keys: impl FnOnce() -> Result<Vec<Key>, String>,
) -> Result<Profile, String> {
    #[derive(Deserialize)]
    struct Header {
        alg: String,
        kid: String,
    }
    let parts: Vec<&str> = token.split('.').collect();
    let [head, payload, signature] = parts[..] else { return Err("malformed token".into()) };
    let header: Header = decode_json(head)?;
    if header.alg != "RS256" {
        return Err("unexpected algorithm".into());
    }
    let key = keys()?.into_iter().find(|k| k.kid == header.kid).ok_or("unknown signing key")?;
    let signed = &token[..head.len() + 1 + payload.len()];
    RsaPublicKeyComponents { n: decode(&key.n)?, e: decode(&key.e)? }
        .verify(&RSA_PKCS1_2048_8192_SHA256, signed.as_bytes(), &decode(signature)?)
        .map_err(|_| "bad signature")?;
    let profile: Profile = decode_json(payload)?;
    if !["accounts.google.com", "https://accounts.google.com"].contains(&profile.iss.as_str()) {
        return Err("wrong issuer".into());
    }
    if profile.aud != client_id {
        return Err("wrong audience".into());
    }
    if profile.exp * 1000.0 <= now_ms as f64 {
        return Err("expired".into());
    }
    if !profile.email_verified {
        return Err("email not verified".into());
    }
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use aws_lc_rs::{
        io::Positive,
        rand::SystemRandom,
        signature::{KeyPair, RSA_PKCS1_SHA256, RsaKeyPair},
    };
    use serde_json::{Value, json};

    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    /// Throwaway 2048-bit key made for this test (PKCS#8 DER).
    fn key() -> RsaKeyPair {
        RsaKeyPair::from_pkcs8(include_bytes!("testdata/google-test-key.der")).unwrap()
    }

    fn sign(header: Value, payload: &Value) -> String {
        let enc = |v: &Value| URL_SAFE_NO_PAD.encode(v.to_string());
        let head = format!("{}.{}", enc(&header), enc(payload));
        let key = key();
        let mut signature = vec![0; key.public_modulus_len()];
        key.sign(&RSA_PKCS1_SHA256, &SystemRandom::new(), head.as_bytes(), &mut signature).unwrap();
        format!("{head}.{}", URL_SAFE_NO_PAD.encode(signature))
    }

    fn check(token: &str) -> Result<Profile, String> {
        let key = key();
        let bytes = |n: Positive| URL_SAFE_NO_PAD.encode(n.big_endian_without_leading_zero());
        let jwk = Key {
            kid: "k1".into(),
            n: bytes(key.public_key().modulus()),
            e: bytes(key.public_key().exponent()),
        };
        verify(token, "client-1", NOW, || Ok(vec![jwk]))
    }

    #[test]
    fn tokens_are_checked_for_signature_issuer_audience_expiry_and_verified_email() {
        let good = json!({
            "iss": "https://accounts.google.com", "aud": "client-1", "sub": "123", "email": "a@b.c",
            "email_verified": true, "exp": NOW / 1000 + 600,
        });
        let rs256 = json!({ "alg": "RS256", "kid": "k1" });
        let token = sign(rs256.clone(), &good);
        assert_eq!(check(&token).unwrap().sub, "123");

        for (field, value, expected) in [
            ("iss", json!("https://evil.example"), "wrong issuer"),
            ("aud", json!("other-client"), "wrong audience"),
            ("exp", json!(NOW / 1000), "expired"),
            ("email_verified", json!(false), "email not verified"),
        ] {
            let mut bad = good.clone();
            bad[field] = value;
            assert_eq!(check(&sign(rs256.clone(), &bad)).unwrap_err(), expected);
        }

        let mut forged = good.clone();
        forged["sub"] = json!("999");
        let mut parts: Vec<String> = token.split('.').map(str::to_owned).collect();
        parts[1] = URL_SAFE_NO_PAD.encode(forged.to_string());
        assert_eq!(check(&parts.join(".")).unwrap_err(), "bad signature");

        assert_eq!(
            check(&sign(json!({ "alg": "none", "kid": "k1" }), &good)).unwrap_err(),
            "unexpected algorithm"
        );
        assert_eq!(
            check(&sign(json!({ "alg": "RS256", "kid": "k2" }), &good)).unwrap_err(),
            "unknown signing key"
        );
        assert_eq!(check("").unwrap_err(), "malformed token");
    }
}
