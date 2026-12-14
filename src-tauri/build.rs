fn main() {
    #[cfg(feature = "desktop")]
    {
        // One resource file for the whole app: the executable icon and the
        // version info. A second `embed_resource` archive used to shadow
        // tauri-build's one, which silently dropped the taskbar icon and the
        // version info, so everything is compiled in a single place.
        //
        // The manifest is not handed to tauri-build: tauri-build links its
        // resource file into the binaries only, and the unit-test executable
        // then starts without a manifest. Windows activates the system
        // comctl32 (v5) instead of Common Controls v6, the imports of the
        // Tauri/WebView stack miss their entry points and the test harness dies
        // while it is still being loaded: `STATUS_ENTRYPOINT_NOT_FOUND
        // (0xC0000139)`, before a single test runs. The manifest is embedded
        // for every target below instead, the same way tauri-build 2.8 does it.
        let windows = tauri_build::WindowsAttributes::new_without_app_manifest()
            .window_icon_path("icons/mijia.ico");
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("build desktop resources");
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=icons/mijia.ico");
        // Probe switches must never be baked into cached build script output.
        println!("cargo:rerun-if-env-changed=MIJIA_SKIP_EMBED");
        println!("cargo:rerun-if-env-changed=MIJIA_SKIP_TAURI_BUILD");
        manifest::link_into_every_target();
    }
}

/// The application manifest as a resource of its own, linked into every
/// linkable target of the package: the shipped binaries and the unit-test
/// executable.
#[cfg(feature = "desktop")]
mod manifest {
    /// The manifest is compiled in the build script output directory and
    /// handed to the linker through the unscoped `cargo:rustc-link-arg`.
    /// Cargo applies that one to every linked target, while the scoped
    /// `cargo:rustc-link-arg-tests` only reaches `[[test]]` targets and not
    /// the unit-test executable of the library.
    pub fn link_into_every_target() {
        // Only the MSVC linker understands these switches; the GNU toolchain
        // uses a different linker and needs no manifest to load the harness.
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc") {
            return;
        }
        let out_dir = std::env::var("OUT_DIR").expect("OUT_DIR is set by cargo");
        let script = std::path::Path::new(&out_dir).join("app-manifest.rc");
        std::fs::write(&script, resource_script(include_str!("windows-app-manifest.xml")))
            .expect("write the manifest resource script");
        embed_resource::compile_for_everything(&script, embed_resource::NONE)
            .manifest_required()
            .expect("compile the manifest resource");
        // The linker writes a manifest of its own unless it is told not to, and
        // that one would collide with the manifest carried by the resource.
        println!("cargo:rustc-link-arg=/MANIFEST:NO");
    }

    /// Writes the manifest as a resource script, the same way tauri-winres
    /// writes it for the binaries: resource type 24 (manifest), identifier 1.
    fn resource_script(manifest: &str) -> String {
        let mut script = String::from("1 24\n{\n");
        for line in manifest.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            script.push_str("  \"");
            script.push_str(&escape(line));
            script.push_str("\"\n");
        }
        script.push_str("}\n");
        script
    }

    /// Escapes a line for a quoted resource script string. Double quotes are
    /// doubled, the remaining control characters use the C escapes.
    fn escape(text: &str) -> String {
        let mut escaped = String::new();
        for chr in text.chars() {
            match chr {
                '"' => escaped.push_str("\"\""),
                '\'' => escaped.push_str("\\'"),
                '\\' => escaped.push_str("\\\\"),
                '\n' => escaped.push_str("\\n"),
                '\t' => escaped.push_str("\\t"),
                '\r' => escaped.push_str("\\r"),
                _ => escaped.push(chr),
            }
        }
        escaped
    }
}
