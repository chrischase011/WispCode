//! Which entries Git would ignore, from `.gitignore` files and `.git/info/exclude`.
//! The files are read with the `ignore` crate; Git itself is never run, so this also
//! works in folders that are not trusted.

use std::path::Path;

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::Match;

pub struct IgnoreRules {
    /// Closest folder first: a deeper `.gitignore` overrides the ones above it.
    matchers: Vec<Gitignore>,
}

fn load(dir: &Path, file: &Path) -> Option<Gitignore> {
    if !file.is_file() {
        return None;
    }
    let mut builder = GitignoreBuilder::new(dir);
    // A file with a bad line still applies its good lines.
    let _ = builder.add(file);
    builder.build().ok().filter(|g| !g.is_empty())
}

impl IgnoreRules {
    /// The rules for entries directly inside `dir`, which is `root` or a folder below it.
    pub fn for_dir(root: &Path, dir: &Path) -> Self {
        let mut matchers = Vec::new();
        let mut current = Some(dir);
        while let Some(folder) = current {
            if let Some(g) = load(folder, &folder.join(".gitignore")) {
                matchers.push(g);
            }
            if folder == root || !folder.starts_with(root) {
                break;
            }
            current = folder.parent();
        }
        if let Some(g) = load(root, &root.join(".git").join("info").join("exclude")) {
            matchers.push(g);
        }
        Self { matchers }
    }

    /// `path` must be inside the folder the rules were built for.
    pub fn is_ignored(&self, path: &Path, is_dir: bool) -> bool {
        for matcher in &self.matchers {
            match matcher.matched_path_or_any_parents(path, is_dir) {
                Match::Ignore(_) => return true,
                Match::Whitelist(_) => return false,
                Match::None => {}
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn follows_nested_gitignore_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::write(root.join(".gitignore"), "node_modules/\n*.log\ndist\n").unwrap();
        fs::create_dir_all(root.join("app/node_modules/pkg")).unwrap();
        fs::write(root.join("app/.gitignore"), "!keep.log\nlocal.txt\n").unwrap();
        fs::create_dir_all(root.join(".git/info")).unwrap();
        fs::write(root.join(".git/info/exclude"), "secret.env\n").unwrap();

        let top = IgnoreRules::for_dir(&root, &root);
        assert!(top.is_ignored(&root.join("dist"), true));
        assert!(top.is_ignored(&root.join("error.log"), false));
        assert!(top.is_ignored(&root.join("secret.env"), false));
        assert!(!top.is_ignored(&root.join("app"), true));

        let app = IgnoreRules::for_dir(&root, &root.join("app"));
        assert!(app.is_ignored(&root.join("app/node_modules"), true));
        assert!(app.is_ignored(&root.join("app/local.txt"), false));
        assert!(app.is_ignored(&root.join("app/other.log"), false));
        assert!(!app.is_ignored(&root.join("app/keep.log"), false));
        assert!(!app.is_ignored(&root.join("app/main.rs"), false));

        let inside = IgnoreRules::for_dir(&root, &root.join("app/node_modules"));
        assert!(inside.is_ignored(&root.join("app/node_modules/pkg"), true));
    }
}
