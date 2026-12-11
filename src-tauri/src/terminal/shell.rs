use std::env;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};

/// Profile id for the person's own shell path from settings.
pub const CUSTOM_PROFILE: &str = "custom";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shell {
    pub id: String,
    pub name: String,
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

impl Shell {
    fn new(id: &str, name: &str, program: PathBuf, args: &[&str]) -> Self {
        Self {
            id: id.to_owned(),
            name: name.to_owned(),
            program,
            args: args.iter().map(|a| (*a).to_owned()).collect(),
            env: Vec::new(),
        }
    }

    fn with_env(mut self, key: &str, value: &str) -> Self {
        self.env.push((key.to_owned(), value.to_owned()));
        self
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    id: String,
    name: String,
    path: String,
}

impl From<&Shell> for ProfileInfo {
    fn from(shell: &Shell) -> Self {
        Self {
            id: shell.id.clone(),
            name: shell.name.clone(),
            path: shell.program.to_string_lossy().into_owned(),
        }
    }
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    env::split_paths(&paths)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

fn existing(path: PathBuf) -> Option<PathBuf> {
    path.is_file().then_some(path)
}

/// Starts the profile `id`, the custom path for `custom`, or the first detected shell when `id` is empty.
pub fn resolve(id: Option<&str>, custom_path: Option<&str>) -> AppResult<Shell> {
    match id.map(str::trim).filter(|i| !i.is_empty()) {
        Some(CUSTOM_PROFILE) => custom(custom_path).ok_or(AppError::ShellNotFound),
        Some(id) => profiles()
            .into_iter()
            .find(|p| p.id == id)
            .ok_or(AppError::ShellNotFound),
        None => profiles().into_iter().next().ok_or(AppError::ShellNotFound),
    }
}

/// A custom shell must be an absolute path to an existing file.
fn custom(path: Option<&str>) -> Option<Shell> {
    let path = Path::new(path.map(str::trim).filter(|p| !p.is_empty())?);
    if !path.is_absolute() || !path.is_file() {
        return None;
    }
    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "shell".into());
    Some(Shell::new(CUSTOM_PROFILE, &name, path.to_path_buf(), &[]))
}

/// Shells installed on this machine, preferred first. `custom` is listed when its path is valid.
pub fn available(custom_path: Option<&str>) -> Vec<Shell> {
    let mut list = profiles();
    list.extend(custom(custom_path));
    list
}

/// Drops entries whose program was already listed, keeping the first.
fn dedupe(list: Vec<Shell>) -> Vec<Shell> {
    let mut seen: Vec<(PathBuf, Vec<String>)> = Vec::new();
    list.into_iter()
        .filter(|s| {
            let key = (
                dunce::canonicalize(&s.program).unwrap_or_else(|_| s.program.clone()),
                s.args.clone(),
            );
            let new = !seen.contains(&key);
            seen.push(key);
            new
        })
        .collect()
}

/// Runs a short probe with a deadline, so a broken tool cannot stall the profile list.
fn probe(program: &Path, args: &[&str], limit: Duration) -> Option<Vec<u8>> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.by_ref().take(64 * 1024).read_to_end(&mut out);
        out
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = reader.join().ok()?;
                return status.success().then_some(out);
            }
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(windows)]
fn profiles() -> Vec<Shell> {
    let mut list = Vec::new();
    if let Some(pwsh) = find_on_path("pwsh.exe") {
        list.push(Shell::new("pwsh", "PowerShell", pwsh, &["-NoLogo"]));
    }
    if let Some(preview) =
        find_on_path("pwsh-preview.cmd").and_then(|cmd| existing(cmd.with_file_name("pwsh.exe")))
    {
        list.push(Shell::new(
            "pwsh-preview",
            "PowerShell Preview",
            preview,
            &["-NoLogo"],
        ));
    }
    if let Some(powershell) = find_on_path("powershell.exe") {
        list.push(Shell::new(
            "powershell",
            "Windows PowerShell",
            powershell,
            &["-NoLogo"],
        ));
    }
    let cmd = env::var_os("ComSpec")
        .map(PathBuf::from)
        .and_then(existing)
        .or_else(|| find_on_path("cmd.exe"));
    if let Some(cmd) = cmd {
        list.push(Shell::new("cmd", "Command Prompt", cmd, &[]));
    }
    // CHERE_INVOKING keeps MSYS-style login shells in the folder instead of jumping home.
    if let Some(bash) = git_bash() {
        list.push(
            Shell::new("git-bash", "Git Bash", bash, &["--login", "-i"])
                .with_env("CHERE_INVOKING", "1"),
        );
    }
    for (id, name, root) in [
        ("msys2", "MSYS2", r"C:\msys64\usr\bin\bash.exe"),
        ("cygwin", "Cygwin", r"C:\cygwin64\bin\bash.exe"),
        ("cygwin", "Cygwin", r"C:\cygwin\bin\bash.exe"),
    ] {
        if let Some(bash) = existing(PathBuf::from(root)) {
            list.push(
                Shell::new(id, name, bash, &["--login", "-i"]).with_env("CHERE_INVOKING", "1"),
            );
        }
    }
    for (id, name, exe, args) in [
        ("nu", "Nushell", "nu.exe", &[][..]),
        ("fish", "fish", "fish.exe", &["-l"][..]),
        ("zsh", "zsh", "zsh.exe", &["-l"][..]),
        ("elvish", "Elvish", "elvish.exe", &[][..]),
        ("xonsh", "Xonsh", "xonsh.exe", &[][..]),
    ] {
        if let Some(program) = find_on_path(exe) {
            list.push(Shell::new(id, name, program, args));
        }
    }
    list.extend(wsl_profiles());
    dedupe(list)
}

/// Git for Windows' bash: standard install folders first, then next to `git.exe` on PATH.
#[cfg(windows)]
fn git_bash() -> Option<PathBuf> {
    ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
        .iter()
        .filter_map(|var| env::var_os(var).map(|v| PathBuf::from(v).join("Git")))
        .chain(env::var_os("LOCALAPPDATA").map(|v| PathBuf::from(v).join("Programs").join("Git")))
        // git.exe lives in <root>\cmd or <root>\bin.
        .chain(
            find_on_path("git.exe").and_then(|git| git.parent()?.parent().map(Path::to_path_buf)),
        )
        .map(|root| root.join("bin").join("bash.exe"))
        .find(|bash| bash.is_file())
}

/// One profile per installed WSL distribution.
#[cfg(windows)]
fn wsl_profiles() -> Vec<Shell> {
    let Some(wsl) = env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32").join("wsl.exe"))
        .and_then(existing)
    else {
        return Vec::new();
    };
    let Some(out) = probe(&wsl, &["--list", "--quiet"], Duration::from_secs(2)) else {
        return Vec::new();
    };
    parse_wsl_list(&out)
        .into_iter()
        .map(|distro| {
            let mut shell = Shell::new(
                &format!("wsl:{distro}"),
                &format!("WSL: {distro}"),
                wsl.clone(),
                &[],
            );
            shell.args = vec!["-d".into(), distro];
            shell
        })
        .collect()
}

/// `wsl --list --quiet` prints UTF-16LE, one distribution per line.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_wsl_list(bytes: &[u8]) -> Vec<String> {
    let (pairs, _) = bytes.as_chunks::<2>();
    let units: Vec<u16> = pairs.iter().map(|pair| u16::from_le_bytes(*pair)).collect();
    String::from_utf16_lossy(&units)
        .lines()
        .map(|l| {
            l.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .to_owned()
        })
        .filter(|l| {
            !l.is_empty()
                && l.len() <= 64
                && l.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
        .take(32)
        .collect()
}

#[cfg(not(windows))]
fn profiles() -> Vec<Shell> {
    let login_args = |name: &str| -> &'static [&'static str] {
        match name {
            "bash" | "zsh" | "sh" | "dash" | "ksh" | "mksh" | "fish" | "tcsh" | "csh" | "nu" => {
                &["-l"]
            }
            "pwsh" => &["-Login", "-NoLogo"],
            _ => &[],
        }
    };
    let make = |program: PathBuf| {
        let name = program
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "shell".into());
        let args = login_args(&name);
        Shell::new(&name, &name, program, args)
    };
    let mut list = Vec::new();
    if let Some(login) = env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .and_then(existing)
    {
        list.push(make(login));
    }
    if let Ok(text) = std::fs::read_to_string("/etc/shells") {
        for line in text.lines().map(str::trim).filter(|l| l.starts_with('/')) {
            if let Some(program) = existing(PathBuf::from(line)) {
                list.push(make(program));
            }
        }
    }
    for name in [
        "bash", "zsh", "fish", "nu", "pwsh", "xonsh", "elvish", "dash", "ksh", "tcsh", "sh",
    ] {
        if let Some(program) = find_on_path(name) {
            list.push(make(program));
        }
    }
    let mut list = dedupe(list);
    // Ids must be unique; a second `bash` (another install) becomes `bash-2`.
    let mut used: Vec<String> = Vec::new();
    for shell in &mut list {
        let base = shell.id.clone();
        let mut n = 1;
        while used.contains(&shell.id) {
            n += 1;
            shell.id = format!("{base}-{n}");
            shell.name = format!("{base} ({})", shell.program.display());
        }
        used.push(shell.id.clone());
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_a_default_shell() {
        let shell = resolve(None, None).unwrap();
        assert!(shell.program.is_file());
        assert_eq!(shell, profiles()[0]);
    }

    #[test]
    fn resolves_listed_profiles_by_id_only() {
        let list = profiles();
        let mut ids: Vec<_> = list.iter().map(|p| p.id.clone()).collect();
        ids.dedup();
        assert_eq!(ids.len(), list.len(), "profile ids must be unique");
        for profile in list {
            assert_eq!(resolve(Some(&profile.id), None).unwrap(), profile);
        }
        assert!(matches!(
            resolve(Some("no-such-shell"), None),
            Err(AppError::ShellNotFound)
        ));
    }

    #[test]
    fn custom_profile_needs_an_absolute_existing_path() {
        assert!(matches!(
            resolve(Some(CUSTOM_PROFILE), Some("bash")),
            Err(AppError::ShellNotFound)
        ));
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("nope.exe");
        assert!(resolve(Some(CUSTOM_PROFILE), missing.to_str()).is_err());
        let real = dir.path().join("myshell.exe");
        std::fs::write(&real, b"").unwrap();
        let shell = resolve(Some(CUSTOM_PROFILE), real.to_str()).unwrap();
        assert_eq!(shell.name, "myshell");
        assert_eq!(available(real.to_str()).last().unwrap().id, CUSTOM_PROFILE);
    }

    #[test]
    fn parses_wsl_distribution_list() {
        let text = "\u{feff}Ubuntu-22.04\r\ndocker-desktop\r\n\r\nbad name;rm\r\n";
        let bytes: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(parse_wsl_list(&bytes), ["Ubuntu-22.04", "docker-desktop"]);
    }
}
