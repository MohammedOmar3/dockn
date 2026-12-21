//! Server copy of the theme registry: keys, labels and which ones need Pro.
//! Keep in step with frontend/src/themes/registry.ts and scripts/gen_themes.py.

use crate::error::AppError;

pub struct ThemeDef {
    pub key: &'static str,
    pub label: &'static str,
    pub pro: bool,
}

pub const THEMES: &[ThemeDef] = &[
    ThemeDef { key: "lyngen", label: "Lyngen", pro: false },
    ThemeDef { key: "baikal", label: "Baikal", pro: true },
    ThemeDef { key: "brofjorden", label: "Brofjorden", pro: true },
    ThemeDef { key: "trossachs", label: "Trossachs", pro: true },
    ThemeDef { key: "gurudongmar", label: "Gurudongmar", pro: true },
    ThemeDef { key: "herbert", label: "Herbert Lake", pro: true },
    ThemeDef { key: "dusk", label: "Dusk", pro: false },
    ThemeDef { key: "dawn", label: "Dawn", pro: true },
    ThemeDef { key: "golden", label: "Golden hour", pro: true },
    ThemeDef { key: "bluehour", label: "Blue hour", pro: true },
    ThemeDef { key: "ember", label: "Ember", pro: true },
    ThemeDef { key: "fog", label: "Fog", pro: true },
];

pub fn find(key: &str) -> Option<&'static ThemeDef> {
    THEMES.iter().find(|t| t.key == key)
}

/// A theme the user may save: it exists, and it is free or the user has Pro.
pub fn check_theme(key: &str, is_pro: bool) -> Result<(), AppError> {
    let theme = find(key).ok_or_else(|| AppError::BadRequest("Unknown theme".into()))?;
    if theme.pro && !is_pro {
        return Err(AppError::Forbidden(format!("{} comes with Pro.", theme.label)));
    }
    Ok(())
}

/// A cover is any theme's image, or (with Pro) one of the user's uploads as `upload:<uuid>`.
pub fn check_cover(cover: &str, is_pro: bool) -> Result<(), AppError> {
    if let Some(id) = cover.strip_prefix("upload:") {
        uuid::Uuid::parse_str(id).map_err(|_| AppError::BadRequest("Unknown cover".into()))?;
        if !is_pro {
            return Err(AppError::Forbidden("Your own covers come with Pro.".into()));
        }
        return Ok(());
    }
    find(cover).map(|_| ()).ok_or_else(|| AppError::BadRequest("Unknown cover".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(err: AppError) -> String {
        match err {
            AppError::Forbidden(m) | AppError::BadRequest(m) => m,
            other => format!("{other:?}"),
        }
    }

    #[test]
    fn pro_gate() {
        let err = check_theme("baikal", false).unwrap_err();
        assert!(matches!(err, AppError::Forbidden(_)));
        assert_eq!(message(err), "Baikal comes with Pro.");
        assert!(check_theme("baikal", true).is_ok());
        assert!(check_theme("dusk", false).is_ok());
        assert!(check_theme("lyngen", false).is_ok());
        let err = check_theme("nope", true).unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
        assert_eq!(message(err), "Unknown theme");
    }

    #[test]
    fn cover_rules() {
        let id = "upload:0b8e2f8a-6a0e-4c43-9a49-1b1a9f6cfe11";
        assert!(matches!(check_cover(id, false), Err(AppError::Forbidden(_))));
        assert!(check_cover(id, true).is_ok());
        assert!(check_cover("lyngen", false).is_ok());
        assert!(check_cover("golden", false).is_ok(), "covers are not Pro-gated except uploads");
        assert!(matches!(check_cover("upload:not-a-uuid", true), Err(AppError::BadRequest(_))));
        assert!(matches!(check_cover("nope", true), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn registry_has_twelve_with_two_free() {
        assert_eq!(THEMES.len(), 12);
        let free: Vec<_> = THEMES.iter().filter(|t| !t.pro).map(|t| t.key).collect();
        assert_eq!(free, vec!["lyngen", "dusk"]);
        assert_eq!(find("golden").map(|t| t.label), Some("Golden hour"));
    }
}
