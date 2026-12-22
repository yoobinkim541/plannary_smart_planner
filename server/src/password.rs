//! Password hashes. New ones are `scrypt$<salt>$<hash>` (base64). Accounts moved over from Firebase Auth keep
//! Firebase's modified scrypt, `firebase$<salt>$<hash>`, until their first successful login. `!` means no password.

use aes::cipher::{KeyIvInit, StreamCipher};
use aws_lc_rs::rand::{SecureRandom, SystemRandom};
use base64::{
    Engine, alphabet,
    engine::{GeneralPurpose, GeneralPurposeConfig, general_purpose::STANDARD},
};
use scrypt::{Params, scrypt};
use serde::Deserialize;
use subtle::ConstantTimeEq;

pub const NO_PASSWORD: &str = "!";

/// N = 2^14, r = 8, p = 1, 64 bytes: Node's `crypto.scrypt` defaults, which every stored hash was made with.
fn derive(password: &str, salt: &[u8], log_n: u8, r: u32, out: &mut [u8]) -> Option<()> {
    let params = Params::new(log_n, r, 1, Params::RECOMMENDED_LEN).ok()?;
    scrypt(password.as_bytes(), salt, &params, out).ok()
}

pub fn hash(password: &str) -> String {
    let mut salt = [0u8; 16];
    SystemRandom::new().fill(&mut salt).expect("the OS random source works");
    let mut key = [0u8; 64];
    derive(password, &salt, 14, 8, &mut key).expect("the parameters are valid");
    format!("scrypt${}${}", STANDARD.encode(salt), STANDARD.encode(key))
}

/// Accepts the standard and the URL-safe alphabet, padded or not: Firebase exports hashes in the URL-safe one.
fn decode(text: &str) -> Option<Vec<u8>> {
    const LENIENT: GeneralPurpose = GeneralPurpose::new(
        &alphabet::STANDARD,
        GeneralPurposeConfig::new()
            .with_encode_padding(false)
            .with_decode_padding_mode(base64::engine::DecodePaddingMode::RequireNone)
            .with_decode_allow_trailing_bits(true),
    );
    LENIENT.decode(text.trim_end_matches('=').replace('-', "+").replace('_', "/")).ok()
}

pub fn verify(password: &str, stored: &str, firebase: Option<&FirebaseHash>) -> bool {
    let mut parts = stored.split('$');
    let (Some(scheme), Some(salt), Some(hash)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let (Some(salt), Some(expected)) = (decode(salt), decode(hash)) else { return false };
    if expected.is_empty() {
        return false;
    }
    let actual = match scheme {
        "scrypt" => {
            let mut key = vec![0u8; expected.len()];
            derive(password, &salt, 14, 8, &mut key).map(|()| key)
        }
        "firebase" => firebase.and_then(|config| config.hash(password, salt)),
        _ => None,
    };
    actual.is_some_and(|actual| actual.ct_eq(&expected).into())
}

pub fn needs_rehash(stored: &str) -> bool {
    stored.starts_with("firebase$")
}

/// Password-hash parameters of the old Firebase project (FIREBASE_HASH_CONFIG).
pub struct FirebaseHash {
    signer_key: Vec<u8>,
    salt_separator: Vec<u8>,
    rounds: u32,
    memory_cost: u8,
}

impl FirebaseHash {
    pub fn parse(json: &str) -> Option<Self> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Raw {
            signer_key: String,
            salt_separator: String,
            rounds: u32,
            memory_cost: u8,
        }
        let raw: Raw = serde_json::from_str(json).ok()?;
        Params::new(raw.memory_cost, raw.rounds, 1, Params::RECOMMENDED_LEN).ok()?;
        Some(Self {
            signer_key: decode(&raw.signer_key)?,
            salt_separator: decode(&raw.salt_separator)?,
            rounds: raw.rounds,
            memory_cost: raw.memory_cost,
        })
    }

    /// The project's signer key, AES-256-CTR encrypted (zero IV) with a key derived from the password.
    /// https://github.com/firebase/scrypt
    fn hash(&self, password: &str, mut salt: Vec<u8>) -> Option<Vec<u8>> {
        salt.extend_from_slice(&self.salt_separator);
        let mut key = [0u8; 64];
        derive(password, &salt, self.memory_cost, self.rounds, &mut key)?;
        let mut out = self.signer_key.clone();
        ctr::Ctr128BE::<aes::Aes256>::new_from_slices(&key[..32], &[0u8; 16]).ok()?.apply_keystream(&mut out);
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_made_by_the_node_server_still_verify() {
        // crypto.scryptSync("secret123", Buffer.alloc(16, 7), 64)
        let stored = include_str!("testdata/node-scrypt-hash.txt").trim();
        assert!(verify("secret123", stored, None));
        assert!(!verify("secret124", stored, None));
    }

    #[test]
    fn firebase_hashes_verify_in_both_base64_alphabets() {
        // Sample project and account from https://github.com/firebase/scrypt
        let config = FirebaseHash::parse(
            r#"{"signerKey":"jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==",
                "saltSeparator":"Bw==","rounds":8,"memoryCost":14}"#,
        );
        let standard = "firebase$42xEC+ixf3L2lw==$lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==";
        let url_safe = standard.replace('+', "-").replace('/', "_");
        for stored in [standard, &url_safe] {
            assert!(verify("user1password", stored, config.as_ref()));
            assert!(!verify("user2password", stored, config.as_ref()));
            assert!(!verify("user1password", stored, None), "refused without the project's keys");
        }
    }

    #[test]
    fn accounts_without_a_password_never_match() {
        for stored in [NO_PASSWORD, "", "scrypt$$", "scrypt$a$", "plain$YQ$YQ"] {
            assert!(!verify("", stored, None) && !verify(NO_PASSWORD, stored, None), "{stored}");
        }
    }
}
