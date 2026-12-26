//! The next meeting, read from the Calendar app, which may include Google and others. Nothing about
//! it leaves the Mac, and from the notes of an event only the link to join gets to the interface.
use serde::Serialize;

#[derive(Serialize, Debug, PartialEq)]
pub struct Meeting {
    title: String,
    /// Seconds since 1970.
    start: f64,
    end: f64,
    /// Where to join, if it is a call on a service Cais knows.
    link: Option<String>,
}

/// The first known one in the text. Only https, so a link can never open something on the Mac.
fn call(text: &str) -> Option<String> {
    text.match_indices("https://").find_map(|(at, _)| {
        let end = text[at..].find(|c: char| c.is_whitespace() || c.is_control() || "<>\"'()[]{}|\\^`".contains(c)).map_or(text.len(), |n| at + n);
        let url = text[at..end].trim_end_matches(['.', ',', ';', ':', '!']);
        let rest = &url["https://".len()..];
        let (host, path) = rest.split_once('/')?;
        let host = host.to_ascii_lowercase();
        let of = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));
        let known = !path.is_empty()
            && match host.as_str() {
                "meet.google.com" | "teams.live.com" | "whereby.com" | "meet.jit.si" | "facetime.apple.com" => true,
                "teams.microsoft.com" => path.starts_with("l/meetup-join") || path.starts_with("meet/"),
                _ if of("zoom.us") => ["j/", "my/", "w/", "s/"].iter().any(|p| path.starts_with(p)),
                _ => of("webex.com"),
            };
        known.then(|| url.to_string())
    })
}

#[cfg(target_os = "macos")]
mod calendar {
    use super::{call, Meeting};
    use block2::RcBlock;
    use objc2::{available, rc::Retained, runtime::Bool};
    use objc2_event_kit::{EKAuthorizationStatus, EKEntityType, EKEvent, EKEventStatus, EKEventStore, EKParticipantStatus};
    use objc2_foundation::{NSDate, NSError};
    use std::{sync::mpsc, time::Duration};

    pub fn access(ask: bool) -> &'static str {
        let status = || unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) };
        if ask && status() == EKAuthorizationStatus::NotDetermined {
            let store = unsafe { EKEventStore::new() };
            let (send, receive) = mpsc::channel();
            let answer = RcBlock::new(move |_: Bool, _: *mut NSError| {
                let _ = send.send(());
            });
            unsafe {
                if available!(macos = 14.0) {
                    store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&answer));
                } else {
                    #[allow(deprecated)]
                    store.requestAccessToEntityType_completion(EKEntityType::Event, RcBlock::as_ptr(&answer));
                }
            }
            let _ = receive.recv_timeout(Duration::from_secs(120));
        }
        match status() {
            EKAuthorizationStatus::FullAccess => "granted",
            EKAuthorizationStatus::NotDetermined => "unasked",
            _ => "denied",
        }
    }

    fn declined(event: &EKEvent) -> bool {
        unsafe {
            event.attendees().is_some_and(|people| people.iter().any(|p| p.isCurrentUser() && p.participantStatus() == EKParticipantStatus::Declined))
        }
    }

    fn meeting(event: &EKEvent) -> Meeting {
        let parts: [Option<Retained<_>>; 3] = unsafe { [event.URL().and_then(|u| u.absoluteString()), event.location(), event.notes()] };
        Meeting {
            title: unsafe { event.title() }.to_string(),
            start: unsafe { event.startDate() }.timeIntervalSince1970(),
            end: unsafe { event.endDate() }.timeIntervalSince1970(),
            link: parts.iter().flatten().find_map(|text| call(&text.to_string())),
        }
    }

    pub fn soon() -> Vec<Meeting> {
        if access(false) != "granted" {
            return Vec::new();
        }
        unsafe {
            let store = EKEventStore::new();
            let (from, to) = (NSDate::dateWithTimeIntervalSinceNow(-3600.0), NSDate::dateWithTimeIntervalSinceNow(3600.0 * 3.0));
            let wanted = store.predicateForEventsWithStartDate_endDate_calendars(&from, &to, None);
            store
                .eventsMatchingPredicate(&wanted)
                .iter()
                .filter(|e| !e.isAllDay() && e.status() != EKEventStatus::Canceled && !declined(e))
                .map(|e| meeting(&e))
                .collect()
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod calendar {
    pub fn access(_: bool) -> &'static str {
        "denied"
    }
    pub fn soon() -> Vec<super::Meeting> {
        Vec::new()
    }
}

/// "granted", "denied" or "unasked". macOS shows its question only once.
#[tauri::command(async)]
pub fn agenda_access(ask: bool) -> &'static str {
    calendar::access(ask)
}

/// Meetings going on now or starting in the next hours, in order.
#[tauri::command(async)]
pub fn agenda_next() -> Vec<Meeting> {
    let mut found = calendar::soon();
    found.sort_by(|a, b| a.start.total_cmp(&b.start));
    found.truncate(20);
    found
}

#[cfg(test)]
mod tests {
    use super::call;

    #[test]
    fn finds_the_link_of_the_call() {
        let found = |text: &str| call(text).unwrap_or_default();
        assert_eq!(found("Entre: <https://meet.google.com/abc-defg-hij>. Até!"), "https://meet.google.com/abc-defg-hij");
        assert_eq!(found("https://empresa.com/pauta\nhttps://us02web.zoom.us/j/123?pwd=x."), "https://us02web.zoom.us/j/123?pwd=x");
        assert_eq!(found("https://teams.microsoft.com/l/meetup-join/19%3a/0"), "https://teams.microsoft.com/l/meetup-join/19%3a/0");
        for other in ["http://meet.google.com/abc", "https://zoom.us.evil.com/j/1", "https://evilzoom.us/j/1", "https://meet.google.com/", "https://zoom.us/pricing", "ação"] {
            assert_eq!(call(other), None, "{other}");
        }
        assert_eq!(call("https://user@meet.google.com/abc"), None);
    }
}
