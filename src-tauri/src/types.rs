//! Writes `src/data/generated.ts`, the TypeScript side of everything the interface and Rust exchange.
use crate::{
    api::{Call, Overview},
    avatar, branches, changes, conflict, diff,
    git::Code,
    history, hosting, repositories, setup, shell, signin, window,
};
use std::{
    any::TypeId,
    collections::{BTreeMap, HashSet},
    path::Path,
};
use ts_rs::{Config, TS, TypeVisitor};

struct Types {
    config: Config,
    seen: HashSet<TypeId>,
    found: BTreeMap<String, String>,
}

impl TypeVisitor for Types {
    fn visit<T: TS + 'static + ?Sized>(&mut self) {
        if !self.seen.insert(TypeId::of::<T>()) {
            return;
        }
        // Numbers, lists and the like need no declaration, but may hold something that does.
        if T::output_path().is_some() {
            let name = T::ident(&self.config);
            let text = T::docs().unwrap_or_default() + "export " + &T::decl(&self.config);
            let other = self.found.insert(name.clone(), text);
            assert!(other.is_none(), "Two types are called {name}. Rename one.");
        }
        T::visit_dependencies(self);
        T::visit_generics(self);
    }
}

#[test]
fn the_interface_knows_the_same_types() {
    let mut types = Types {
        // JSON has no large integers, and none of ours come near the limit of a normal number.
        config: Config::new().with_large_int("number"),
        seen: HashSet::new(),
        found: BTreeMap::new(),
    };
    // Requests, with everything in them.
    types.visit::<Call>();
    // Answers. `Answers` in src/data/api.ts says which request gets which.
    types.visit::<repositories::Loaded>();
    types.visit::<repositories::Folders>();
    types.visit::<shell::Tools>();
    types.visit::<avatar::Found>();
    types.visit::<Overview>();
    types.visit::<diff::Patch>();
    types.visit::<changes::Stash>();
    types.visit::<branches::Branches>();
    types.visit::<branches::Blocked>();
    types.visit::<branches::Comparison>();
    types.visit::<branches::Worktree>();
    types.visit::<conflict::Pieces>();
    types.visit::<hosting::Pulls>();
    types.visit::<hosting::Made>();
    types.visit::<hosting::Found>();
    types.visit::<history::Page>();
    types.visit::<history::Details>();
    types.visit::<setup::Config>();
    // Errors, events and the menu bar.
    types.visit::<Code>();
    types.visit::<signin::Question>();
    types.visit::<window::Entry>();

    let codes = &types.found["ErrorCode"];
    for code in Code::ALL {
        assert!(codes.contains(&format!("\"{}\"", code.name())), "{codes}");
    }

    let mut text =
        String::from("// Written by `cargo test` from the types in src-tauri. Do not edit.\n");
    for declaration in types.found.values() {
        text += "\n";
        // One line for each request, so a change to one is easy to see.
        text += &declaration.replace(" | { \"cmd\"", "\n  | { \"cmd\"");
        text += "\n";
    }
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/data/generated.ts");
    let old = std::fs::read_to_string(&file).unwrap_or_default();
    if old.replace("\r\n", "\n") != text {
        std::fs::write(&file, text).unwrap();
        panic!(
            "src/data/generated.ts was out of date and is written again. Run the tests once more."
        );
    }
}
