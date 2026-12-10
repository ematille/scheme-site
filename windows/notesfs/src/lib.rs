//! File operations for Scheme's notes folder. Every path is relative, '/'-separated,
//! and must stay inside the folder: anything else is refused before the disk is touched.

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Serialize, PartialEq)]
pub struct Entry {
    pub path: String,
    pub mtime: u64,
}

/// Turns a relative path into one inside `root`, or refuses it.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let refuse = || Err(format!("not a path inside the notes folder: {rel:?}"));
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.contains(':') || rel.contains('\0') {
        return refuse();
    }
    let mut out = root.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.ends_with('.') || part.ends_with(' ') {
            return refuse();
        }
        // Windows device names, with or without an extension, never name a real file.
        let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
        if matches!(stem.as_str(), "con" | "prn" | "aux" | "nul") || ((stem.starts_with("com") || stem.starts_with("lpt")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit() && stem.as_bytes()[3] != b'0') {
            return refuse();
        }
        out.push(part);
    }
    Ok(out)
}

fn mtime_of(p: &Path) -> Result<u64, String> {
    let m = fs::metadata(p).and_then(|m| m.modified()).map_err(|e| e.to_string())?;
    Ok(m.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))
}

fn is_note(name: &str) -> bool {
    let l = name.to_lowercase();
    !name.starts_with('.') && (l.ends_with(".txt") || l.ends_with(".md"))
}

/// The .txt and .md files in the folder and its subfolders one level down, sorted by path.
/// Names starting with '.' (the .scheme folder, temporary files) are skipped.
pub fn list(root: &Path) -> Result<Vec<Entry>, String> {
    let mut out = Vec::new();
    let read = |dir: &Path| -> Result<Vec<fs::DirEntry>, String> {
        match fs::read_dir(dir) {
            Ok(it) => Ok(it.filter_map(|e| e.ok()).collect()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.to_string()),
        }
    };
    for e in read(root)? {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') { continue; }
        let ft = e.file_type().map_err(|e| e.to_string())?;
        if ft.is_dir() {
            for f in read(&e.path())? {
                let leaf = f.file_name().to_string_lossy().into_owned();
                if f.file_type().map(|t| t.is_file()).unwrap_or(false) && is_note(&leaf) {
                    out.push(Entry { path: format!("{name}/{leaf}"), mtime: mtime_of(&f.path())? });
                }
            }
        } else if ft.is_file() && is_note(&name) {
            out.push(Entry { path: name, mtime: mtime_of(&e.path())? });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The file's text, or None if it does not exist.
pub fn read(root: &Path, rel: &str) -> Result<Option<String>, String> {
    match fs::read(resolve(root, rel)?) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Writes the whole file: a temporary file beside it first, then a rename over it,
/// so a crash leaves either the old text or the new, never half of one.
pub fn write(root: &Path, rel: &str, text: &str) -> Result<u64, String> {
    let target = resolve(root, rel)?;
    let dir = target.parent().ok_or("no folder")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = target.file_name().ok_or("no file name")?.to_string_lossy().into_owned();
    let tmp = dir.join(format!(".~{name}.tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, &target)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    mtime_of(&target)
}

/// Moves a file. Refuses if another file already has the new name;
/// a change of letter case only is allowed.
pub fn rename(root: &Path, from: &str, to: &str) -> Result<u64, String> {
    let (a, b) = (resolve(root, from)?, resolve(root, to)?);
    if b.exists() && from.to_lowercase() != to.to_lowercase() {
        return Err(format!("{to:?} already exists"));
    }
    if let Some(dir) = b.parent() { fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    fs::rename(&a, &b).map_err(|e| e.to_string())?;
    mtime_of(&b)
}

/// Deletes a file. A file that is already gone is fine.
pub fn remove(root: &Path, rel: &str) -> Result<(), String> {
    match fs::remove_file(resolve(root, rel)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_root() -> PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("notesfs-test-{}-{}", std::process::id(), n));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn resolve_refuses_escapes() {
        let root = temp_root();
        for bad in ["../x.txt", "/x.txt", "C:/x.txt", "a\\..\\..\\x", ".scheme/../../x", "", "a//b.txt", "./a.txt"] {
            assert!(resolve(&root, bad).is_err(), "should refuse {bad:?}");
        }
        for bad in [".. /x.txt", "Vol./x.txt", "a /x.txt", "CON.txt", "nul", "Album/aux.txt", "com1.md", "x.txt."] {
            assert!(resolve(&root, bad).is_err(), "should refuse Windows-unsafe {bad:?}");
        }
        for good in ["Album 1/Verse.txt", ".scheme/notes.json", ".scheme/history/a.json"] {
            let p = resolve(&root, good).unwrap();
            assert!(p.starts_with(&root), "{good:?} resolved outside");
        }
    }

    #[test]
    fn list_filters() {
        let root = temp_root();
        for p in ["a.txt", "b.md", "c.png", ".scheme/notes.json", ".~a.txt.tmp", "Album/d.txt", "Album/Deeper/e.txt"] {
            let full = root.join(p);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, "x").unwrap();
        }
        let got: Vec<String> = list(&root).unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(got, vec!["Album/d.txt", "a.txt", "b.md"]);
    }

    #[test]
    fn write_is_atomic_and_creates_dirs() {
        let root = temp_root();
        let m = write(&root, "Album/x.txt", "hi").unwrap();
        assert!(m > 0);
        assert_eq!(fs::read_to_string(root.join("Album/x.txt")).unwrap(), "hi");
        write(&root, "Album/x.txt", "new").unwrap();
        assert_eq!(fs::read_to_string(root.join("Album/x.txt")).unwrap(), "new");
        let names: Vec<String> = fs::read_dir(root.join("Album")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(names, vec!["x.txt"]);
    }

    #[test]
    fn rename_refuses_taken() {
        let root = temp_root();
        write(&root, "a.txt", "A").unwrap();
        write(&root, "b.txt", "B").unwrap();
        assert!(rename(&root, "a.txt", "b.txt").is_err());
        assert_eq!(read(&root, "a.txt").unwrap().as_deref(), Some("A"));
        assert_eq!(read(&root, "b.txt").unwrap().as_deref(), Some("B"));
        rename(&root, "a.txt", "A.txt").unwrap();
        assert_eq!(read(&root, "A.txt").unwrap().as_deref(), Some("A"));
        rename(&root, "A.txt", "Album/c.txt").unwrap();
        assert_eq!(read(&root, "Album/c.txt").unwrap().as_deref(), Some("A"));
    }

    #[test]
    fn read_missing_is_none() {
        let root = temp_root();
        assert_eq!(read(&root, "nope.txt").unwrap(), None);
        remove(&root, "nope.txt").unwrap();
    }
}
