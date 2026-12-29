fn main() {
    println!("cargo:rerun-if-changed=native");
    if std::env::var("CARGO_CFG_TARGET_OS").unwrap() == "macos" {
        cc::Build::new()
            .file("native/mac.m")
            .flag("-fobjc-arc")
            .compile("desktop");
        for fw in [
            "AppKit",
            "ApplicationServices",
            "CoreGraphics",
            "Foundation",
        ] {
            println!("cargo:rustc-link-lib=framework={fw}");
        }
    } else {
        cc::Build::new()
            .file("native/windows.c")
            .define("UNICODE", None)
            .define("_UNICODE", None)
            .flag_if_supported("/utf-8")
            .compile("desktop");
        for name in [
            "user32", "gdi32", "wtsapi32", "advapi32", "dwmapi", "msimg32", "shcore",
        ] {
            println!("cargo:rustc-link-lib={name}");
        }
    }
    let commands = &[
        "get_snapshot",
        "check_access",
        "request_access",
        "begin_pick",
        "edit_picks",
        "arm_task",
        "cancel_task",
        "reset_draft",
        "quit_task",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(
                tauri_build::WindowsAttributes::new()
                    .app_manifest(include_str!("native/app.manifest")),
            )
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("app manifest");
}
