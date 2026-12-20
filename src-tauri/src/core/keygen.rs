//! The keys in `~/.ssh` for a user who has no `ssh-keygen` (a phone):
//! the ones there listed, an ed25519 key made, one pasted in kept. A key
//! is a private key file and its `.pub` beside it, as ssh-keygen leaves
//! them; a private key is never read back to the page.

use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

use russh::keys::ssh_key::private::{Ed25519Keypair, KeypairData};
use russh::keys::ssh_key::LineEnding;
use russh::keys::PrivateKey;

use super::config;

/// A key of `~/.ssh`: its file's name, the path a config names it by,
/// and its public half as `authorized_keys` takes it.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    pub name: String,
    pub path: String,
    pub public: String,
}

fn dir() -> PathBuf {
    config::get().ssh_dir.clone()
}

/// A key file's name as the page gives it: a file name, nothing more.
fn file(name: &str) -> Result<PathBuf, String> {
    if name.is_empty()
        || name.len() > 64
        || name.starts_with('.')
        || name.ends_with(".pub")
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.@".contains(c))
        || ["config", "known_hosts", "authorized_keys"].contains(&name)
    {
        return Err(format!("{name:?} is no name for a key"));
    }
    Ok(dir().join(name))
}

/// The keys of `~/.ssh`: every `.pub` with its private file beside it.
pub fn list() -> Vec<Key> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir()) else {
        return out;
    };
    for e in rd.flatten() {
        let p = e.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(stem) = name.strip_suffix(".pub") else {
            continue;
        };
        let private = dir().join(stem);
        if !private.is_file() {
            continue;
        }
        if let Ok(public) = std::fs::read_to_string(&p) {
            out.push(Key {
                name: stem.to_string(),
                path: format!("~/.ssh/{stem}"),
                public: public.trim().to_string(),
            });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn keep(name: &str, key: &PrivateKey) -> Result<Key, String> {
    let path = file(name)?;
    if path.exists() {
        return Err(format!("there is a key named {name} already"));
    }
    let d = dir();
    if !d.exists() {
        std::fs::create_dir_all(&d).map_err(|e| format!("{}: {e}", d.display()))?;
        let _ = std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o700));
    }
    let private = key.to_openssh(LineEnding::LF).map_err(|e| e.to_string())?;
    let public = key.public_key().to_openssh().map_err(|e| e.to_string())?;
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| format!("{}: {e}", path.display()))?;
        f.write_all(private.as_bytes())
            .map_err(|e| format!("{}: {e}", path.display()))?;
    }
    let pubpath = d.join(format!("{name}.pub"));
    std::fs::write(&pubpath, format!("{public}\n"))
        .map_err(|e| format!("{}: {e}", pubpath.display()))?;
    super::log::info(format!("the key {name} kept in ~/.ssh"));
    Ok(Key {
        name: name.to_string(),
        path: format!("~/.ssh/{name}"),
        public,
    })
}

use std::os::unix::fs::OpenOptionsExt;

/// A new ed25519 key under `name`, with the device's name for a comment.
pub fn generate(name: &str, comment: &str) -> Result<Key, String> {
    file(name)?;
    let mut seed = [0u8; 32];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut seed))
        .map_err(|e| format!("no randomness for a key: {e}"))?;
    let pair = Ed25519Keypair::from_seed(&seed);
    seed.fill(0);
    let key = PrivateKey::new(KeypairData::Ed25519(pair), comment).map_err(|e| e.to_string())?;
    keep(name, &key)
}

/// A private key pasted in (OpenSSH's format, or PEM), kept under `name`
/// as it was given, encrypted or not; one that does not read is refused.
pub fn import(name: &str, text: &str) -> Result<Key, String> {
    file(name)?;
    let key = match PrivateKey::from_openssh(text.trim()) {
        Ok(k) => k,
        Err(_) => russh::keys::decode_secret_key(text.trim(), None).map_err(|_| {
            "this is no private key, or one with a passphrase in a format other than OpenSSH's"
                .to_string()
        })?,
    };
    keep(name, &key)
}

/// Take a key away, both its files.
pub fn remove(name: &str) -> Result<(), String> {
    let path = file(name)?;
    std::fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let _ = std::fs::remove_file(dir().join(format!("{name}.pub")));
    super::log::info(format!("the key {name} taken out of ~/.ssh"));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_key_may_have() {
        assert!(file("id_ed25519").is_ok());
        assert!(file("work-2026").is_ok());
        for bad in [
            "",
            ".hidden",
            "a/b",
            "x.pub",
            "config",
            "known_hosts",
            "a b",
        ] {
            assert!(file(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_key_made_reads_as_one() {
        let mut seed = [7u8; 32];
        seed[0] = 1;
        let pair = Ed25519Keypair::from_seed(&seed);
        let key = PrivateKey::new(KeypairData::Ed25519(pair), "me@phone").unwrap();
        let text = key.to_openssh(LineEnding::LF).unwrap();
        let back = PrivateKey::from_openssh(text.as_str()).unwrap();
        assert_eq!(back.public_key(), key.public_key());
        let public = key.public_key().to_openssh().unwrap();
        assert!(public.starts_with("ssh-ed25519 ") && public.ends_with(" me@phone"));
    }
}
