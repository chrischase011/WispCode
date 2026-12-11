use crate::error::{blocking, AppError, AppResult};

const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;

/// Plain text on the system clipboard; empty when it holds no text.
#[tauri::command]
pub async fn clipboard_read_text() -> AppResult<String> {
    // arboard can deadlock on Linux when called from the main thread.
    blocking(|| {
        let text = match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
            Ok(text) => text,
            Err(arboard::Error::ContentNotAvailable) => String::new(),
            Err(_) => return Err(AppError::Internal),
        };
        if text.len() > MAX_TEXT_BYTES {
            return Err(AppError::TooLarge {
                size: text.len() as u64,
                limit: MAX_TEXT_BYTES as u64,
            });
        }
        Ok(text)
    })
    .await
}

#[tauri::command]
pub async fn clipboard_write_text(text: String) -> AppResult<()> {
    if text.len() > MAX_TEXT_BYTES {
        return Err(AppError::TooLarge {
            size: text.len() as u64,
            limit: MAX_TEXT_BYTES as u64,
        });
    }
    blocking(move || {
        arboard::Clipboard::new()
            .and_then(|mut c| c.set_text(text))
            .map_err(|_| AppError::Internal)
    })
    .await
}
