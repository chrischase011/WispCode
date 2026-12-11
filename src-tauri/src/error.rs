use serde::{Serialize, Serializer};

/// Errors returned across the IPC boundary.
///
/// Messages are written for the person using the app and never include absolute
/// paths or file contents, so they are safe to show and to log.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("No folder is open.")]
    NoWorkspace,
    #[error("That location is outside the open folder.")]
    OutsideWorkspace,
    #[error("That path is not valid.")]
    InvalidPath,
    #[error("The file or folder no longer exists.")]
    NotFound,
    #[error("Permission was denied.")]
    PermissionDenied,
    #[error("The file is read-only.")]
    ReadOnly,
    #[error("The file changed on disk after it was opened.")]
    Conflict,
    #[error("The file looks like binary data.")]
    Binary,
    #[error("The file is {size} bytes, which is over the {limit}-byte limit.")]
    TooLarge { size: u64, limit: u64 },
    #[error("The file is not valid UTF-8.")]
    Encoding,
    #[error("That is a folder, not a file.")]
    IsDirectory,
    #[error("A file with that name already exists.")]
    AlreadyExists,
    #[error("Only web links (http and https) can be opened.")]
    InvalidUrl,
    #[error("The link could not be opened in your browser.")]
    OpenFailed,
    #[error("The item could not be moved to the Recycle Bin.")]
    TrashFailed,
    #[error("A folder cannot be moved or copied into itself.")]
    CopyIntoItself,
    #[error("That folder has more than {limit} items, which is too many to copy here.")]
    TooManyEntries { limit: usize },
    #[error("No shell was found. Set one in Settings under Terminal.")]
    ShellNotFound,
    #[error("That terminal has already closed.")]
    TerminalClosed,
    #[error("Too many terminals are open. Close one and try again.")]
    TooManyTerminals,
    #[error("Language servers run only in trusted folders.")]
    Restricted,
    #[error("That language server is not installed.")]
    LanguageServerMissing,
    #[error("The language server could not be started.")]
    LanguageServerFailed,
    #[error("The language server has stopped.")]
    LanguageServerClosed,
    #[error("The language server is not responding.")]
    LanguageServerBusy,
    #[error("Too many language servers are running.")]
    TooManyLanguageServers,
    #[error("{0}")]
    InvalidExtension(String),
    #[error("That assistant is not installed.")]
    AssistantMissing,
    #[error("Assistants run only in trusted folders.")]
    AssistantRestricted,
    #[error("The assistant could not be started.")]
    AssistantFailed,
    #[error("Too many assistant replies are running. Wait for one to finish.")]
    AssistantBusy,
    #[error("{0}")]
    GitFailed(String),
    #[error("The search pattern is not valid: {0}")]
    InvalidPattern(String),
    #[error("Settings could not be saved: {0}")]
    InvalidSettings(String),
    #[error("A file system error occurred ({0}).")]
    Io(String),
    #[error("An internal error occurred.")]
    Internal,
}

impl AppError {
    /// Stable identifier the frontend can branch on.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::NoWorkspace => "noWorkspace",
            Self::OutsideWorkspace => "outsideWorkspace",
            Self::InvalidPath => "invalidPath",
            Self::NotFound => "notFound",
            Self::PermissionDenied => "permissionDenied",
            Self::ReadOnly => "readOnly",
            Self::Conflict => "conflict",
            Self::Binary => "binary",
            Self::TooLarge { .. } => "tooLarge",
            Self::Encoding => "encoding",
            Self::IsDirectory => "isDirectory",
            Self::AlreadyExists => "alreadyExists",
            Self::InvalidUrl => "invalidUrl",
            Self::OpenFailed => "openFailed",
            Self::TrashFailed => "trashFailed",
            Self::CopyIntoItself => "copyIntoItself",
            Self::TooManyEntries { .. } => "tooManyEntries",
            Self::ShellNotFound => "shellNotFound",
            Self::TerminalClosed => "terminalClosed",
            Self::TooManyTerminals => "tooManyTerminals",
            Self::Restricted => "restricted",
            Self::LanguageServerMissing => "languageServerMissing",
            Self::LanguageServerFailed => "languageServerFailed",
            Self::LanguageServerClosed => "languageServerClosed",
            Self::LanguageServerBusy => "languageServerBusy",
            Self::TooManyLanguageServers => "tooManyLanguageServers",
            Self::InvalidExtension(_) => "invalidExtension",
            Self::AssistantMissing => "assistantMissing",
            Self::AssistantRestricted => "assistantRestricted",
            Self::AssistantFailed => "assistantFailed",
            Self::AssistantBusy => "assistantBusy",
            Self::GitFailed(_) => "gitFailed",
            Self::InvalidPattern(_) => "invalidPattern",
            Self::InvalidSettings(_) => "invalidSettings",
            Self::Io(_) => "io",
            Self::Internal => "internal",
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        use std::io::ErrorKind;
        match err.kind() {
            ErrorKind::NotFound => Self::NotFound,
            ErrorKind::PermissionDenied => Self::PermissionDenied,
            ErrorKind::IsADirectory => Self::IsDirectory,
            ErrorKind::InvalidData => Self::Encoding,
            // The kind is enough to diagnose; the full message can contain paths.
            kind => Self::Io(kind.to_string()),
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

/// Runs blocking file system work off the async executor threads.
pub async fn blocking<T, F>(work: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> AppResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| AppError::Internal)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_kind_and_message() {
        let json = serde_json::to_value(AppError::Conflict).unwrap();
        assert_eq!(json["kind"], "conflict");
        assert_eq!(
            json["message"],
            "The file changed on disk after it was opened."
        );
    }

    #[test]
    fn io_errors_do_not_leak_paths() {
        let err = std::io::Error::other("C:\\secret\\path failed");
        let app: AppError = err.into();
        assert!(!app.to_string().contains("secret"));
    }
}
