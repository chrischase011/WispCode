mod error;
mod filesystem;
mod fsutil;
mod settings;
mod themes;
mod workspace;

use tauri::Manager;

use settings::SettingsPath;
use themes::ThemesState;
use workspace::{SessionStore, WorkspaceState};

pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            app.manage(SettingsPath(config_dir.join("settings.json")));
            app.manage(ThemesState::new(config_dir.join("themes")));
            app.manage(SessionStore::load(data_dir.join("session.json")));
            app.manage(WorkspaceState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            workspace::workspace_pick,
            workspace::workspace_restore,
            workspace::workspace_recent,
            workspace::workspace_open_recent,
            workspace::workspace_forget_recent,
            workspace::workspace_close,
            filesystem::fs_list_dir,
            filesystem::fs_read_text,
            filesystem::fs_stat,
            filesystem::fs_write_text,
            settings::settings_load,
            settings::settings_save,
            themes::themes_list,
            themes::themes_watch,
            themes::themes_save,
            themes::themes_open_folder,
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        eprintln!("WispCode failed to start: {err}");
        std::process::exit(1);
    }
}
