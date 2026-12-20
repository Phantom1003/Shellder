//! A copy over sftp, where ssh is in this process: what `ssh::copy` has
//! the sftp binary do, `put -r -p` and `get -r -p` from a batch, with
//! `-a` for a copy that goes on from where an earlier one stopped, and
//! between two hosts through this machine as `scp -3` does. One sftp
//! channel per host side, on its connection.

use std::future::Future;
use std::io::SeekFrom;
use std::pin::Pin;
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWrite, AsyncWriteExt};

use super::{for_host, runtime, Connection, Output};
use crate::core::remotefs;
use crate::core::ssh::FileSource;

/// One side of a copy.
enum Side {
    Local,
    /// The sftp channel, and the connection it is on, held for the copy.
    Remote(SftpSession, #[allow(dead_code)] Arc<Connection>),
}

/// What a copy needs to know of an item.
struct Meta {
    dir: bool,
    size: u64,
    mode: Option<u32>,
    atime: Option<u32>,
    mtime: Option<u32>,
}

type Reader = Box<dyn AsyncRead + Unpin + Send>;
type Writer = Box<dyn AsyncWrite + Unpin + Send>;

fn says(path: &str, e: impl std::fmt::Display) -> String {
    format!("{path}: {e}")
}

impl Side {
    async fn of(source: &FileSource) -> Result<Side, String> {
        let Some(host) = source.host() else {
            return Ok(Side::Local);
        };
        let host = host.to_string();
        // The login blocks (its questions): off the runtime's threads.
        let conn = tokio::task::spawn_blocking(move || for_host(&host))
            .await
            .map_err(|e| e.to_string())??;
        let ch = conn
            .handle
            .channel_open_session()
            .await
            .map_err(|e| e.to_string())?;
        ch.request_subsystem(true, "sftp")
            .await
            .map_err(|e| e.to_string())?;
        let s = SftpSession::new(ch.into_stream())
            .await
            .map_err(|e| format!("sftp: {e}"))?;
        Ok(Side::Remote(s, conn))
    }

    async fn stat(&self, path: &str) -> Result<Meta, String> {
        match self {
            Side::Local => {
                let m = tokio::fs::metadata(path).await.map_err(|e| says(path, e))?;
                use std::os::unix::fs::MetadataExt;
                Ok(Meta {
                    dir: m.is_dir(),
                    size: m.len(),
                    mode: Some(m.mode() & 0o7777),
                    atime: u32::try_from(m.atime()).ok(),
                    mtime: u32::try_from(m.mtime()).ok(),
                })
            }
            Side::Remote(s, _) => {
                let m = s.metadata(path).await.map_err(|e| says(path, e))?;
                Ok(Meta {
                    dir: m.is_dir(),
                    size: m.size.unwrap_or(0),
                    mode: m.permissions.map(|p| p & 0o7777),
                    atime: m.atime,
                    mtime: m.mtime,
                })
            }
        }
    }

    async fn list(&self, path: &str) -> Result<Vec<String>, String> {
        let mut names = Vec::new();
        match self {
            Side::Local => {
                let mut dir = tokio::fs::read_dir(path).await.map_err(|e| says(path, e))?;
                while let Some(e) = dir.next_entry().await.map_err(|e| says(path, e))? {
                    names.push(e.file_name().to_string_lossy().into_owned());
                }
            }
            Side::Remote(s, _) => {
                for e in s.read_dir(path).await.map_err(|e| says(path, e))? {
                    names.push(e.file_name());
                }
            }
        }
        names.retain(|n| n != "." && n != "..");
        names.sort();
        Ok(names)
    }

    async fn make_dir(&self, path: &str) -> Result<(), String> {
        let made = match self {
            Side::Local => tokio::fs::create_dir(path).await.map_err(|e| e.to_string()),
            Side::Remote(s, _) => s.create_dir(path).await.map_err(|e| e.to_string()),
        };
        match made {
            Ok(()) => Ok(()),
            // One that is there already is gone into, as sftp does.
            Err(e) => match self.stat(path).await {
                Ok(m) if m.dir => Ok(()),
                _ => Err(says(path, e)),
            },
        }
    }

    async fn reader(&self, path: &str, from: u64) -> Result<Reader, String> {
        match self {
            Side::Local => {
                let mut f = tokio::fs::File::open(path)
                    .await
                    .map_err(|e| says(path, e))?;
                if from > 0 {
                    f.seek(SeekFrom::Start(from))
                        .await
                        .map_err(|e| says(path, e))?;
                }
                Ok(Box::new(f))
            }
            Side::Remote(s, _) => {
                let mut f = s.open(path).await.map_err(|e| says(path, e))?;
                if from > 0 {
                    f.seek(SeekFrom::Start(from))
                        .await
                        .map_err(|e| says(path, e))?;
                }
                Ok(Box::new(f))
            }
        }
    }

    /// The file written afresh, or from `at` on, keeping what is before.
    async fn writer(&self, path: &str, at: u64) -> Result<Writer, String> {
        match self {
            Side::Local => {
                let mut o = tokio::fs::OpenOptions::new();
                o.write(true).create(true);
                if at == 0 {
                    o.truncate(true);
                }
                let mut f = o.open(path).await.map_err(|e| says(path, e))?;
                if at > 0 {
                    f.seek(SeekFrom::Start(at))
                        .await
                        .map_err(|e| says(path, e))?;
                }
                Ok(Box::new(f))
            }
            Side::Remote(s, _) => {
                let mut f = if at == 0 {
                    s.create(path).await
                } else {
                    s.open_with_flags(path, OpenFlags::WRITE).await
                }
                .map_err(|e| says(path, e))?;
                if at > 0 {
                    f.seek(SeekFrom::Start(at))
                        .await
                        .map_err(|e| says(path, e))?;
                }
                Ok(Box::new(f))
            }
        }
    }

    /// The item's mode and times as the source has them (`-p`).
    async fn keep(&self, path: &str, m: &Meta) {
        match self {
            Side::Local => {
                use std::os::unix::fs::PermissionsExt;
                if let Some(mode) = m.mode {
                    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
                }
                if let (Some(a), Some(t)) = (m.atime, m.mtime) {
                    let at =
                        |s: u32| std::time::UNIX_EPOCH + std::time::Duration::from_secs(s as u64);
                    let times = std::fs::FileTimes::new()
                        .set_accessed(at(a))
                        .set_modified(at(t));
                    // A directory is opened read-only for it.
                    if let Ok(f) = std::fs::File::open(path) {
                        let _ = f.set_times(times);
                    }
                }
            }
            Side::Remote(s, _) => {
                // The times go together or not at all.
                let (atime, mtime) = match (m.atime, m.mtime) {
                    (Some(a), Some(t)) => (Some(a), Some(t)),
                    _ => (None, None),
                };
                let attrs = FileAttributes {
                    permissions: m.mode,
                    atime,
                    mtime,
                    ..FileAttributes::empty()
                };
                let _ = s.set_metadata(path, attrs).await;
            }
        }
    }
}

/// Copy `paths` from `from` into `directory` on `to`, as `ssh::copy`
/// does; `cancelled` is asked between pieces.
pub fn copy(
    paths: &[String],
    from: &FileSource,
    directory: &str,
    to: &FileSource,
    resume: bool,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Output {
    let work = async {
        let src = Side::of(from).await?;
        let dst = Side::of(to).await?;
        match dst.stat(directory).await {
            Ok(m) if m.dir => {}
            Ok(_) => return Err(says(directory, "Not a directory")),
            Err(e) => return Err(e),
        }
        let c = Copy {
            src: &src,
            dst: &dst,
            resume,
            cancelled,
        };
        for p in paths {
            let into = remotefs::join(directory, &remotefs::last_component(p));
            c.item(p.trim_end_matches('/').to_string(), into).await?;
        }
        Ok(())
    };
    match runtime().block_on(work) {
        Ok(()) => Output {
            status: 0,
            stdout: String::new(),
            stderr: String::new(),
        },
        Err(e) => Output {
            status: 1,
            stdout: String::new(),
            stderr: e,
        },
    }
}

struct Copy<'a> {
    src: &'a Side,
    dst: &'a Side,
    resume: bool,
    cancelled: &'a (dyn Fn() -> bool + Sync),
}

impl Copy<'_> {
    /// `from` on the source side to `to` on the other, a directory with
    /// all it holds.
    fn item<'b>(
        &'b self,
        from: String,
        to: String,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + 'b>> {
        Box::pin(async move {
            let m = self.src.stat(&from).await?;
            if m.dir {
                self.dst.make_dir(&to).await?;
                for name in self.src.list(&from).await? {
                    self.item(remotefs::join(&from, &name), remotefs::join(&to, &name))
                        .await?;
                }
            } else {
                self.file(&from, &to, m.size).await?;
            }
            self.dst.keep(&to, &m).await;
            Ok(())
        })
    }

    async fn file(&self, from: &str, to: &str, size: u64) -> Result<(), String> {
        // Going on: a file that is there whole is left alone, one cut
        // short is completed, as `sftp -a` does.
        let mut at = 0;
        if self.resume {
            if let Ok(there) = self.dst.stat(to).await {
                if !there.dir && there.size >= size {
                    return Ok(());
                }
                if !there.dir {
                    at = there.size;
                }
            }
        }
        let mut r = self.src.reader(from, at).await?;
        let mut w = self.dst.writer(to, at).await?;
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            if (self.cancelled)() {
                let _ = w.shutdown().await;
                return Err("cancelled".into());
            }
            let n = r.read(&mut buf).await.map_err(|e| says(from, e))?;
            if n == 0 {
                break;
            }
            w.write_all(&buf[..n]).await.map_err(|e| says(to, e))?;
        }
        w.flush().await.map_err(|e| says(to, e))?;
        w.shutdown().await.map_err(|e| says(to, e))?;
        Ok(())
    }
}
