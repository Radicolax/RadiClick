use crate::Result;
use chrono::{LocalResult, NaiveDateTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Timing {
    At {
        local_date: String,
        local_time: String,
        expected_zone: String,
    },
    After {
        duration_ms: u64,
    },
}
#[derive(Clone, Debug)]
pub struct Stamp {
    pub wall: i64,
    pub mono: Instant,
    pub zone: String,
}
pub fn zone() -> String {
    iana_time_zone::get_timezone().unwrap_or_default()
}
impl Stamp {
    pub fn now() -> Self {
        let zone = zone();
        Self {
            zone,
            wall: Utc::now().timestamp_millis(),
            mono: Instant::now(),
        }
    }
}
#[derive(Clone, Debug)]
pub struct Schedule {
    pub timing: Timing,
    origin: Stamp,
    pub target: i64,
    due: Option<Instant>,
}
impl Schedule {
    pub fn new(timing: Timing, now: Stamp) -> Result<Self> {
        let (target, due) = match &timing {
            Timing::After { duration_ms: ms } => {
                if !(1000..=359_999_000).contains(ms) || ms % 1000 != 0 {
                    return Err("InvalidDuration");
                }
                (
                    now.wall + *ms as i64,
                    Some(now.mono + Duration::from_millis(*ms)),
                )
            }
            Timing::At {
                local_date,
                local_time,
                expected_zone,
            } => {
                if *expected_zone != now.zone {
                    return Err("ClockChanged");
                }
                let tz = now
                    .zone
                    .parse::<chrono_tz::Tz>()
                    .map_err(|_| "UnknownZone")?;
                if local_date.len() != 10 || local_time.len() != 8 {
                    return Err("InvalidTime");
                }
                let raw = format!("{local_date} {local_time}");
                let local = NaiveDateTime::parse_from_str(&raw, "%Y-%m-%d %H:%M:%S")
                    .map_err(|_| "InvalidTime")?;
                if local.format("%Y-%m-%d %H:%M:%S").to_string() != raw
                    || local_time.ends_with(":60")
                {
                    return Err("InvalidTime");
                }
                let when = match tz.from_local_datetime(&local) {
                    LocalResult::Single(v) => v.timestamp_millis(),
                    LocalResult::Ambiguous(_, _) => return Err("AmbiguousTime"),
                    LocalResult::None => return Err("InvalidTime"),
                };
                if when <= now.wall {
                    return Err("PastTime");
                }
                (when, None)
            }
        };
        Ok(Self {
            timing,
            origin: now,
            target,
            due,
        })
    }
    pub fn deadline_utc(&self) -> i64 {
        self.due.map_or(self.target, |due| {
            self.origin.wall + due.saturating_duration_since(self.origin.mono).as_millis() as i64
        })
    }
    pub fn remaining(&self, n: &Stamp) -> i64 {
        if let Some(end) = self.due {
            if n.mono < end {
                (end - n.mono).as_nanos().div_ceil(1_000_000) as i64
            } else {
                -((n.mono - end).as_nanos().div_ceil(1_000_000) as i64)
            }
        } else {
            self.target - n.wall
        }
    }
    pub fn check(&self, n: &Stamp) -> Result<i64> {
        if matches!(self.timing, Timing::At { .. }) {
            let skew = n.wall - self.origin.wall - (n.mono - self.origin.mono).as_millis() as i64;
            if n.zone != self.origin.zone || skew.abs() > 2000 {
                return Err("ClockChanged");
            }
        }
        let remaining = self.remaining(n);
        if remaining < -1000 {
            Err("Missed")
        } else {
            Ok(remaining)
        }
    }
    pub fn next(&mut self, now: Instant, interval: u64) {
        self.due = Some(now + Duration::from_millis(interval));
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn stamp() -> Stamp {
        Stamp {
            mono: Instant::now(),
            wall: 1_798_761_600_000,
            zone: "America/New_York".into(),
        }
    }
    fn at(d: &str, t: &str) -> Result<Schedule> {
        Schedule::new(
            Timing::At {
                local_date: d.into(),
                local_time: t.into(),
                expected_zone: stamp().zone,
            },
            stamp(),
        )
    }
    #[test]
    fn local_time() {
        assert_eq!(at("2027-03-14", "02:30:00").unwrap_err(), "InvalidTime");
        assert_eq!(at("2027-11-07", "01:30:00").unwrap_err(), "AmbiguousTime");
        assert_eq!(at("2021-01-01", "09:22:00").unwrap_err(), "PastTime");
        assert_eq!(at("2027-01-01", "10:00:60").unwrap_err(), "InvalidTime");
        let t = at("2027-12-31", "23:59:59").unwrap();
        let mut n = t.origin.clone();
        n.wall += 2001;
        assert_eq!(t.check(&n), Err("ClockChanged"));
        n.wall -= 2001;
        n.zone = "Asia/Shanghai".into();
        assert_eq!(t.check(&n), Err("ClockChanged"));
    }
    #[test]
    fn monotonic_and_late() {
        let mut n = stamp();
        let mut t = Schedule::new(Timing::After { duration_ms: 5000 }, n.clone()).unwrap();
        n.zone = "Asia/Shanghai".into();
        n.wall += 40_000;
        n.mono += Duration::from_millis(4999);
        assert_eq!(t.check(&n), Ok(1));
        n.mono += Duration::from_millis(1001);
        assert_eq!(t.check(&n), Ok(-1000));
        n.mono += Duration::from_millis(1);
        assert_eq!(t.check(&n), Err("Missed"));
        t.next(n.mono, 300);
        assert_eq!(t.check(&n), Ok(300));
        n.mono += Duration::from_micros(299999);
        assert_eq!(t.check(&n), Ok(1));
        for ms in [0, 999, 1001, 360000000] {
            assert!(Schedule::new(Timing::After { duration_ms: ms }, n.clone()).is_err())
        }
    }
}
