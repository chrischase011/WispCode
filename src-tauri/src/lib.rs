mod assistant;
mod clipboard;
mod error;
mod extensions;
mod filesystem;
mod fsutil;
mod git;
mod links;
mod lsp;
mod search;
mod settings;
mod terminal;
mod themes;
mod workspace;

use tauri::Manager;

use assistant::AssistantState;
use extensions::ExtensionsState;
use lsp::LspState;
use search::SearchState;
use settings::SettingsPath;
use terminal::TerminalState;
use themes::ThemesState;
use workspace::{SessionStore, TrustStore, WorkspaceState};

pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            app.manage(SettingsPath(config_dir.join("settings.json")));
            app.manage(ThemesState::new(config_dir.join("themes")));
            app.manage(ExtensionsState::new(
                data_dir.join("extensions"),
                config_dir.join("extensions.json"),
            ));
            app.manage(SessionStore::load(data_dir.join("session.json")));
            app.manage(TrustStore::load(data_dir.join("trust.json")));
            app.manage(WorkspaceState::default());
            app.manage(TerminalState::default());
            app.manage(SearchState::default());
            app.manage(LspState::default());
            app.manage(AssistantState::new(data_dir.join("assistant")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clipboard::clipboard_read_text,
            clipboard::clipboard_write_text,
            workspace::workspace_pick,
            workspace::workspace_restore,
            workspace::workspace_recent,
            workspace::workspace_open_recent,
            workspace::workspace_forget_recent,
            workspace::workspace_close,
            workspace::workspace_set_trusted,
            workspace::workspace_trusted_list,
            workspace::workspace_remove_trusted,
            git::git_status,
            git::ops::git_stage,
            git::ops::git_unstage,
            git::ops::git_discard,
            git::ops::git_commit,
            git::ops::git_show,
            search::search_text,
            search::search_cancel,
            search::search_replace,
            search::search_files,
            filesystem::fs_list_dir,
            filesystem::fs_read_text,
            filesystem::fs_stat,
            filesystem::fs_write_text,
            filesystem::fs_create,
            filesystem::fs_copy,
            filesystem::fs_read_bytes,
            filesystem::fs_move,
            filesystem::fs_trash,
            links::open_url,
            links::reveal_path,
            links::terminal_resolve_paths,
            filesystem::fs_reveal,
            settings::settings_load,
            settings::settings_save,
            themes::themes_list,
            themes::themes_watch,
            themes::themes_save,
            themes::themes_open_folder,
            extensions::extensions_list,
            extensions::extensions_read,
            extensions::extensions_pick,
            extensions::extensions_install,
            extensions::extensions_uninstall,
            extensions::extensions_set_enabled,
            terminal::terminal_spawn,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_ack,
            terminal::terminal_kill,
            terminal::terminal_kill_all,
            terminal::terminal_profiles,
            lsp::lsp_detect,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            lsp::lsp_stop_all,
            assistant::assistant_detect,
            assistant::assistant_send,
            assistant::assistant_cancel,
            assistant::assistant_cancel_all,
            assistant::assistant_decide,
            assistant::assistant_undo,
        ])
        .build(tauri::generate_context!());

    match result {
        Ok(app) => app.run(|handle, event| {
            if let tauri::RunEvent::Exit = event {
                handle.state::<TerminalState>().kill_all();
                handle.state::<LspState>().stop_all();
                handle.state::<AssistantState>().stop_all();
            }
        }),
        Err(err) => {
            eprintln!("WispCode failed to start: {err}");
            std::process::exit(1);
        }
    }
}
