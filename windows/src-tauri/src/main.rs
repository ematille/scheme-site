// Scheme for Windows: the browser version of Scheme in a window, with notes kept as text files.
// The page reaches the notes folder only through the fs_* commands, and notesfs keeps every path inside it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

struct NotesRoot(Mutex<PathBuf>);

fn root(s: &State<'_, NotesRoot>) -> PathBuf {
    s.0.lock().unwrap().clone()
}

fn root_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("notes-root.txt"))
}

/// The saved notes folder, or Documents\Scheme.
fn initial_root(app: &AppHandle) -> PathBuf {
    if let Some(saved) = root_file(app).and_then(|f| std::fs::read_to_string(f).ok()) {
        let p = PathBuf::from(saved.trim());
        if p.is_absolute() {
            return p;
        }
    }
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).unwrap_or_else(|_| PathBuf::from("."));
    docs.join("Scheme")
}

#[tauri::command]
fn fs_list(s: State<'_, NotesRoot>) -> Result<Vec<notesfs::Entry>, String> {
    notesfs::list(&root(&s))
}
#[tauri::command]
fn fs_read(s: State<'_, NotesRoot>, path: String) -> Result<Option<String>, String> {
    notesfs::read(&root(&s), &path)
}
#[tauri::command]
fn fs_write(s: State<'_, NotesRoot>, path: String, text: String) -> Result<u64, String> {
    notesfs::write(&root(&s), &path, &text)
}
#[tauri::command]
fn fs_rename(s: State<'_, NotesRoot>, from: String, to: String) -> Result<u64, String> {
    notesfs::rename(&root(&s), &from, &to)
}
#[tauri::command]
fn fs_remove(s: State<'_, NotesRoot>, path: String) -> Result<(), String> {
    notesfs::remove(&root(&s), &path)
}

#[tauri::command]
fn notes_root(s: State<'_, NotesRoot>) -> String {
    root(&s).to_string_lossy().into_owned()
}

/// Lets the person choose another notes folder. Nothing is moved: notes are read from the new folder.
#[tauri::command]
async fn pick_notes_root(app: AppHandle, s: State<'_, NotesRoot>) -> Result<Option<String>, String> {
    let current = root(&s);
    let Some(picked) = app.dialog().file().set_title("Choose your notes folder").set_directory(&current).blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    if let Some(f) = root_file(&app) {
        if let Some(dir) = f.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(f, path.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    }
    *s.0.lock().unwrap() = path.clone();
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
fn open_notes_root(app: AppHandle, s: State<'_, NotesRoot>) -> Result<(), String> {
    app.opener().open_path(root(&s).to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Saves a backup or export through the Windows Save dialog. False when the person cancels.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, bytes: Vec<u8>) -> Result<bool, String> {
    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Ok(docs) = app.path().document_dir() {
        dialog = dialog.set_directory(docs);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

/// The newer version waiting on GitHub, if there is one. Errors (offline, no release yet) read as none.
#[tauri::command]
async fn check_update(app: AppHandle) -> Option<String> {
    let update = app.updater().ok()?.check().await.ok()??;
    Some(update.version)
}

/// Downloads and installs the newer version, then restarts Scheme on it.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?.ok_or("no update")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let root = initial_root(app.handle());
            std::fs::create_dir_all(&root)?;
            app.manage(NotesRoot(Mutex::new(root)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs_list, fs_read, fs_write, fs_rename, fs_remove, notes_root, pick_notes_root, open_notes_root, save_file, check_update, install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Scheme");
}
