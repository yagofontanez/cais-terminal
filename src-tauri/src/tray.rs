//! The icon in the Mac's menu bar. The interface decides what the menu says, since it is the one
//! that knows the conversations; this file draws it and tells the interface what was clicked.
use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, Wry,
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Entry {
    /// Without an id it is only text.
    Item { label: String, id: Option<String> },
    Menu { label: String, items: Vec<Entry> },
    Line,
}

const SIZE: u32 = 36;
/// macOS paints the icon to match the menu bar; the Windows taskbar shows it as it is.
const INK: [u8; 3] = if cfg!(windows) { [232, 163, 92] } else { [0; 3] };

/// A small eclipse: a ring at rest, with rays while an agent works, and full when one needs you.
fn icon(mood: &str) -> Image<'static> {
    let c = (SIZE as f32 - 1.0) / 2.0;
    let mut pixels = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    // 1 inside the shape, 0 outside, soft over one pixel
    let band = |r: f32, from: f32, to: f32| ((r - from + 0.5).clamp(0.0, 1.0)) * ((to - r + 0.5).clamp(0.0, 1.0));
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (dx, dy) = (x as f32 - c, y as f32 - c);
            let r = dx.hypot(dy);
            let bead = (dx - 6.6).hypot(dy + 6.6);
            let shape = match mood {
                "waiting" => band(r, -1.0, 9.5).max(band(r, 12.4, 14.6)),
                "working" => {
                    let turn = (dy.atan2(dx) / std::f32::consts::TAU * 8.0).rem_euclid(1.0) - 0.5;
                    let ray = (1.3 - (turn / 8.0 * std::f32::consts::TAU * r).abs()).clamp(0.0, 1.0);
                    band(r, 7.0, 9.6).max(ray * band(r, 12.0, 15.6))
                }
                _ => band(r, 8.4, 10.6).max(band(bead, -1.0, 3.2)),
            };
            pixels.extend([INK[0], INK[1], INK[2], (shape * 255.0) as u8]);
        }
    }
    Image::new_owned(pixels, SIZE, SIZE)
}

fn build(app: &AppHandle, entry: &Entry) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match entry {
        Entry::Item { label, id: Some(id) } => Box::new(MenuItem::with_id(app, format!("tray:{id}"), label, true, None::<&str>)?),
        Entry::Item { label, id: None } => Box::new(MenuItem::new(app, label, false, None::<&str>)?),
        Entry::Line => Box::new(PredefinedMenuItem::separator(app)?),
        Entry::Menu { label, items } => {
            let items = items.iter().map(|i| build(app, i)).collect::<tauri::Result<Vec<_>>>()?;
            let items: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|i| i.as_ref()).collect();
            Box::new(Submenu::with_items(app, label, true, &items)?)
        }
    })
}

fn menu(app: &AppHandle, entries: &[Entry]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    for entry in entries {
        menu.append(build(app, entry)?.as_ref())?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "tray:show", "Abrir o Cais", true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::quit(app, Some("Encerrar o Cais"))?)?;
    Ok(menu)
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id("cais")
        .icon_templated(icon("idle"))
        .tooltip("Cais")
        .menu(&menu(app, &[])?)
        .on_menu_event(|app, event| {
            let Some(id) = event.id().as_ref().strip_prefix("tray:") else { return };
            // Answering a request leaves the window where it is
            if id == "show" || id.starts_with("open:") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            let _ = app.emit("tray", id);
        })
        .build(app)?;
    Ok(())
}

/// `count` goes next to the icon: how many conversations need the user.
#[tauri::command]
pub fn tray_update(app: AppHandle, mood: String, count: usize, entries: Vec<Entry>) -> Result<(), String> {
    let Some(tray) = app.tray_by_id("cais") else { return Ok(()) };
    let update = || -> tauri::Result<()> {
        tray.set_menu(Some(menu(&app, &entries)?))?;
        tray.set_icon_templated(Some(icon(&mood)))?;
        tray.set_title((count > 0).then(|| count.to_string()))
    };
    update().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_mood_has_its_own_icon() {
        let ink = |mood| icon(mood).rgba().chunks(4).map(|p| p[3] as u32).sum::<u32>();
        assert!(ink("idle") > 0 && ink("idle") < ink("waiting"));
        assert_ne!(ink("idle"), ink("working"));
    }

    #[test]
    fn reads_the_menu_from_the_interface() {
        let entries: Vec<Entry> = serde_json::from_str(r#"[{"type":"item","label":"a"},{"type":"line"},{"type":"menu","label":"b","items":[{"type":"item","label":"c","id":"allow:1"}]}]"#).unwrap();
        assert!(matches!(&entries[2], Entry::Menu { items, .. } if matches!(&items[0], Entry::Item { id: Some(id), .. } if id == "allow:1")));
    }
}
