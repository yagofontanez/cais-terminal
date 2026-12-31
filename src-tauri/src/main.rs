#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod accounts;
mod agenda;
mod awake;
mod chat;
mod claude;
mod client;
mod db;
mod git;
mod music;
mod opencode;
mod preview;
mod projects;
mod pty;
mod radio;
mod report;
mod spotify;
mod system;
mod town;
mod tray;
mod update;
mod usage;
mod vercel;
mod voice;
mod web;
mod work;

use std::{fs, path::PathBuf};
#[cfg(target_os = "macos")]
use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent};

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Returns the saved workspace. An unreadable file is set aside, never overwritten.
#[tauri::command(async)]
fn load_state(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    let path = data_dir(&app)?.join("state.json");
    let Ok(text) = fs::read_to_string(&path) else {
        return Ok(None);
    };
    match serde_json::from_str(&text) {
        Ok(value) => Ok(Some(value)),
        Err(_) => {
            let _ = fs::rename(&path, path.with_file_name("state.broken.json"));
            Ok(None)
        }
    }
}

// Runs on the main thread so that successive saves cannot be reordered.
#[tauri::command]
fn save_state(app: AppHandle, state: serde_json::Value) -> Result<(), String> {
    let path = data_dir(&app)?.join("state.json");
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, state.to_string()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn main() {
    let context = tauri::generate_context!();
    if !system::alone(&context.config().identifier) {
        return;
    }
    system::accept_interrupts();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());
    // Custom menu: the default one binds ⌘W to "close window", which the app
    // needs for closing a single pane.
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| {
            let app_menu = Submenu::with_items(
                app,
                "Cais",
                true,
                &[
                    &PredefinedMenuItem::about(app, Some("Sobre o Cais"), Some(AboutMetadata::default()))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, Some("Ocultar Cais"))?,
                    &PredefinedMenuItem::hide_others(app, Some("Ocultar outros"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, Some("Encerrar Cais"))?,
                ],
            )?;
            let edit = Submenu::with_items(
                app,
                "Editar",
                true,
                &[
                    &PredefinedMenuItem::cut(app, Some("Recortar"))?,
                    &PredefinedMenuItem::copy(app, Some("Copiar"))?,
                    &PredefinedMenuItem::paste(app, Some("Colar"))?,
                    &PredefinedMenuItem::select_all(app, Some("Selecionar tudo"))?,
                ],
            )?;
            let window = Submenu::with_items(
                app,
                "Janela",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some("Minimizar"))?,
                    &PredefinedMenuItem::fullscreen(app, Some("Tela cheia"))?,
                ],
            )?;
            Menu::with_items(app, &[&app_menu, &edit, &window])
        });
    builder
        .setup(|app| {
            let dir = data_dir(app.handle())?;
            app.manage(accounts::Signing::default());
            app.manage(chat::Chats::default());
            app.manage(pty::Ptys::new(&dir)?);
            app.manage(update::Updater::new());
            pty::watch(app.handle().clone());
            tray::create(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            awake::awake,
            pty::spawn,
            pty::write,
            pty::resize,
            pty::ack,
            pty::kill,
            projects::list_candidates,
            projects::branches,
            accounts::accounts,
            accounts::account_login,
            accounts::account_code,
            accounts::account_cancel,
            accounts::account_remove,
            chat::chat_open,
            chat::chat_send,
            chat::chat_kill,
            chat::chat_transcript,
            chat::attachment_read,
            chat::attachment_save,
            claude::claude_trusts,
            claude::claude_history,
            claude::claude_commands,
            opencode::opencode_history,
            music::music_listen,
            music::music_stop,
            voice::voice_access,
            voice::voice_start,
            voice::voice_stop,
            git::git_review,
            git::git_changes,
            git::git_accept,
            git::git_unaccept,
            git::git_discard,
            git::git_restore,
            git::git_commit,
            git::git_push,
            git::git_message,
            db::db_sources,
            db::db_tables,
            db::db_run,
            db::db_ask,
            preview::preview_servers,
            preview::preview_open,
            preview::preview_place,
            preview::preview_go,
            preview::preview_page,
            preview::preview_capture,
            preview::preview_close,
            preview::preview_point,
            preview::preview_clean,
            preview::preview_draw,
            preview::preview_client,
            preview::preview_errors,
            client::client_visit,
            radio::radio_free,
            radio::radio_say,
            radio::radio_stop,
            radio::radio_key,
            radio::radio_unkey,
            report::report,
            town::town,
            town::file_edit,
            tray::tray_update,
            usage::usage,
            usage::usage_of,
            usage::usage_total,
            spotify::spotify_state,
            spotify::spotify_send,
            spotify::spotify_play,
            spotify::spotify_search,
            spotify::spotify_look,
            work::work_create,
            work::work_list,
            work::work_review,
            work::work_merge,
            work::work_update,
            work::work_remove,
            vercel::vercel_deployments,
            vercel::vercel_log,
            web::lyrics,
            web::cities,
            web::weather,
            agenda::agenda_access,
            agenda::agenda_next,
            update::update_available,
            update::update_install,
        ])
        .build(context)
        .expect("failed to start Cais")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<chat::Chats>().close_all();
                accounts::account_cancel(app.state());
            }
        });
}
