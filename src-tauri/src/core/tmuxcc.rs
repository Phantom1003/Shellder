//! tmux's control mode, as far as a terminal that keeps its content
//! needs it: what a client started with `tmux -C` is told, line by line,
//! and the commands it sends. Nothing here starts a process: the lines
//! come from whoever runs the client (on pipes; control mode needs no
//! terminal) and the commands go back the same way.
//!
//! A client in control mode gets no screen drawn. tmux tells it what
//! each pane's program wrote, as written (`%output %0 …`, the bytes
//! below a space and the backslash as `\ooo`), so an OSC of the shell
//! integration or a link arrives whole, with no passthrough to ask for;
//! it answers every command with a block (`%begin` … `%end`, or
//! `%error`) and says what else happened (`%exit` when the session or
//! the client ends, `%pause` under flow control). What is typed goes in
//! as `send-keys -H` with the bytes in hex (tmux 3.0 on; an older one
//! takes `send-keys -l` and no control bytes that way), the size as
//! `refresh-client -C`. The session outlives its client: one that comes
//! back with `new-session -A` on the same name is told nothing of what
//! was on the screen, and asks for it (`capture`).
//!
//! `tests/tmux_control.rs` drives a tmux of its own with this.

/// What a line, or the block it ended, says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// What a pane's program wrote, unescaped.
    Output {
        pane: String,
        data: Vec<u8>,
    },
    /// A command's answer: the commands are answered in the order they
    /// were sent, `number` being tmux's own count of them.
    Reply {
        number: u64,
        ok: bool,
        lines: Vec<Vec<u8>>,
    },
    /// Flow control (`pause_after`): tmux holds a pane's output back
    /// until `resume`, and says when it goes on by itself.
    Paused {
        pane: String,
    },
    Continued {
        pane: String,
    },
    /// The client is done: the session ended (its last shell exited), it
    /// was detached or the server went away. The reason, where tmux
    /// gives one.
    Exit {
        reason: Option<String>,
    },
    /// Another client shows this session now.
    Joined {
        session: String,
    },
    /// Any other notification, by its name (`window-add`,
    /// `session-changed`, `layout-change` …).
    Other(String),
}

/// Reads the client's lines. A block's lines are a command's output and
/// are taken as they come, whatever they begin with, until the `%end`
/// or `%error` that carries the block's own time and number.
#[derive(Default)]
pub struct Parser {
    block: Option<Block>,
}

struct Block {
    stamp: Vec<u8>,
    number: u64,
    lines: Vec<Vec<u8>>,
}

impl Parser {
    pub fn new() -> Parser {
        Parser::default()
    }

    /// One line, without its newline (a `\r` before it is dropped: a
    /// client on a terminal gets one).
    pub fn line(&mut self, line: &[u8]) -> Option<Event> {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if let Some(b) = &mut self.block {
            for (word, ok) in [(&b"%end "[..], true), (&b"%error "[..], false)] {
                if line.strip_prefix(word).and_then(stamp_of) == Some(&b.stamp[..]) {
                    let b = self.block.take()?;
                    return Some(Event::Reply {
                        number: b.number,
                        ok,
                        lines: b.lines,
                    });
                }
            }
            b.lines.push(line.to_vec());
            return None;
        }
        let rest = line.strip_prefix(b"%")?;
        let (name, args) = split(rest);
        match name {
            b"begin" => {
                let stamp = stamp_of(args)?;
                let number = std::str::from_utf8(split(split(args).1).0)
                    .ok()?
                    .parse()
                    .ok()?;
                self.block = Some(Block {
                    stamp: stamp.to_vec(),
                    number,
                    lines: Vec::new(),
                });
                None
            }
            b"output" => {
                let (pane, data) = split(args);
                Some(Event::Output {
                    pane: text(pane),
                    data: unescape(data),
                })
            }
            // `%extended-output %0 <age> … : data`: what is between the
            // pane and the colon is tmux's to add to.
            b"extended-output" => {
                let (pane, rest) = split(args);
                let at = rest.windows(3).position(|w| w == b" : ")?;
                Some(Event::Output {
                    pane: text(pane),
                    data: unescape(&rest[at + 3..]),
                })
            }
            b"pause" => Some(Event::Paused {
                pane: text(split(args).0),
            }),
            b"continue" => Some(Event::Continued {
                pane: text(split(args).0),
            }),
            b"exit" => Some(Event::Exit {
                reason: Some(text(args)).filter(|s| !s.is_empty()),
            }),
            // `%client-session-changed client-12 $0 name`.
            b"client-session-changed" => Some(Event::Joined {
                session: text(split(split(args).1).1),
            }),
            _ => Some(Event::Other(text(name))),
        }
    }
}

/// The first word and what follows its space.
fn split(s: &[u8]) -> (&[u8], &[u8]) {
    match s.iter().position(|&c| c == b' ') {
        Some(i) => (&s[..i], &s[i + 1..]),
        None => (s, &[]),
    }
}

/// A block's time and number, the two words its `%begin` and its end
/// share (the flags after them are not compared).
fn stamp_of(args: &[u8]) -> Option<&[u8]> {
    let (time, rest) = split(args);
    let (number, _) = split(rest);
    if time.is_empty() || number.is_empty() || !number.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(&args[..time.len() + 1 + number.len()])
}

fn text(s: &[u8]) -> String {
    String::from_utf8_lossy(s).into_owned()
}

/// A pane's output as its program wrote it: `\ooo` is the byte, any
/// other backslash (tmux writes none) stays.
pub fn unescape(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut i = 0;
    while i < data.len() {
        let oct = |c: u8| (b'0'..=b'7').contains(&c);
        if data[i] == b'\\'
            && i + 3 < data.len()
            && data[i + 1] <= b'3'
            && oct(data[i + 1])
            && oct(data[i + 2])
            && oct(data[i + 3])
        {
            out.push((data[i + 1] - b'0') * 64 + (data[i + 2] - b'0') * 8 + (data[i + 3] - b'0'));
            i += 4;
        } else {
            out.push(data[i]);
            i += 1;
        }
    }
    out
}

/// How many bytes one `send-keys` line carries: a paste goes in several.
const KEYS_A_LINE: usize = 256;

/// The lines that type `bytes` into the pane, as they are: every byte in
/// hex, so nothing is a key's name or the command's own syntax.
pub fn keys(pane: &str, bytes: &[u8]) -> Vec<String> {
    bytes
        .chunks(KEYS_A_LINE)
        .map(|chunk| {
            let mut line = format!("send-keys -t {pane} -H");
            for b in chunk {
                line.push_str(&format!(" {b:02x}"));
            }
            line
        })
        .collect()
}

/// The client's size, which is the session's while it is the only one.
pub fn resize(cols: u16, rows: u16) -> String {
    format!("refresh-client -C {}x{}", cols.max(1), rows.max(1))
}

/// What the pane holds, the lines scrolled away included, with their
/// colours (`-e`) and a wrapped line in one piece (`-J`): what a client
/// that came back draws before the output goes on. The cursor is not in
/// it: `ask_state` asks where it is.
pub fn capture(pane: &str) -> String {
    format!("capture-pane -p -e -J -S - -t {pane}")
}

/// The pane's id, where its cursor is, whether a full-screen program has
/// the alternate screen, its size, and the modes a program set on it
/// (the arrow keys' and the keypad's, the mouse's, the cursor shown,
/// pastes in brackets): one line, read by `state`. Without a pane, the
/// one the client's session shows.
pub fn ask_state(pane: &str) -> String {
    let target = if pane.is_empty() {
        String::new()
    } else {
        format!(" -t {pane}")
    };
    format!(
        "display-message -p{target} '#{{pane_id}} #{{cursor_x}} #{{cursor_y}} #{{alternate_on}} #{{pane_width}} #{{pane_height}} \
         #{{keypad_cursor_flag}} #{{keypad_flag}} #{{cursor_flag}} #{{mouse_standard_flag}} #{{mouse_button_flag}} \
         #{{mouse_all_flag}} #{{mouse_sgr_flag}} #{{bracket_paste_flag}}'"
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct State {
    pub pane: String,
    pub cursor: (u16, u16),
    pub alternate: bool,
    pub size: (u16, u16),
    /// The arrow keys send their application sequences (DECCKM).
    pub app_cursor: bool,
    /// The keypad sends its application sequences.
    pub app_keypad: bool,
    pub cursor_shown: bool,
    /// The mouse reported: presses (1000), with drags (1002), every
    /// move (1003), and in the SGR form (1006).
    pub mouse: [bool; 4],
    pub bracketed_paste: bool,
}

/// The answer to `ask_state`. A mode an older tmux has no word for
/// reads as what a terminal starts with.
pub fn state(line: &[u8]) -> Option<State> {
    let s = std::str::from_utf8(line).ok()?;
    let mut w = s.split(' ');
    let pane = w.next().filter(|p| p.starts_with('%'))?.to_string();
    let mut n = || w.next()?.trim().parse::<u16>().ok();
    let (x, y, alt, cols, rows) = (n()?, n()?, n()?, n()?, n()?);
    let mut flag = |unset: bool| match w.next().map(str::trim) {
        Some("1") => true,
        Some("0") => false,
        _ => unset,
    };
    Some(State {
        pane,
        cursor: (x, y),
        alternate: alt != 0,
        size: (cols, rows),
        app_cursor: flag(false),
        app_keypad: flag(false),
        cursor_shown: flag(true),
        mouse: [flag(false), flag(false), flag(false), flag(false)],
        bracketed_paste: flag(false),
    })
}

/// While a full-screen program has the alternate screen: what the
/// screen under it holds, the lines scrolled away included (`-a` is the
/// screen that is not shown; `-q` says nothing where there is none).
pub fn capture_under(pane: &str) -> String {
    format!("capture-pane -p -e -J -a -q -S - -t {pane}")
}

/// What the pane shows and no more, its lines as they are laid out: a
/// full-screen program's screen.
pub fn capture_shown(pane: &str) -> String {
    format!("capture-pane -p -e -t {pane}")
}

/// What a terminal that came back is written, to show what the pane
/// holds: cleared, `lines` (the answer to `capture`; or, under a
/// full-screen program, `under` the answer to `capture_under`, then the
/// alternate screen with `lines` the answer to `capture_shown`), the
/// cursor where it is, and the modes the program had set, which the
/// terminal was told once and tmux alone remembers.
pub fn restore(state: &State, under: &[Vec<u8>], lines: &[Vec<u8>]) -> Vec<u8> {
    fn put(out: &mut Vec<u8>, lines: &[Vec<u8>]) {
        for (i, line) in lines.iter().enumerate() {
            if i > 0 {
                out.extend_from_slice(b"\r\n");
            }
            out.extend_from_slice(line);
            out.extend_from_slice(b"\x1b[0m");
        }
    }
    let mut out =
        b"\x1b[0m\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[H\x1b[2J\x1b[3J"
            .to_vec();
    if state.alternate {
        put(&mut out, under);
        out.extend_from_slice(b"\x1b[?1049h\x1b[H\x1b[2J");
    }
    put(&mut out, lines);
    out.extend_from_slice(
        format!("\x1b[{};{}H", state.cursor.1 + 1, state.cursor.0 + 1).as_bytes(),
    );
    let mode = |on: bool, n: u16| format!("\x1b[?{n}{}", if on { 'h' } else { 'l' });
    let mut modes = mode(state.app_cursor, 1);
    modes.push_str(if state.app_keypad { "\x1b=" } else { "\x1b>" });
    for (on, n) in state.mouse.iter().zip([1000, 1002, 1003, 1006]) {
        if *on {
            modes.push_str(&mode(true, n));
        }
    }
    modes.push_str(&mode(state.bracketed_paste, 2004));
    modes.push_str(&mode(state.cursor_shown, 25));
    out.extend_from_slice(modes.as_bytes());
    out
}

/// The session's options a Shellder writes for the next client, this
/// machine's or another's: a client has shown it (`SEEN`), the user left
/// it there to come back to (`LEFT`), and the command started last, with
/// when (`CMD`: seconds since 1970, a space, its words).
pub const SEEN: &str = "@shellder-seen";
pub const LEFT: &str = "@shellder-left";
pub const CMD: &str = "@shellder-cmd";

/// What the shell integration has the shell say of itself, on the
/// directory it reports (OSC 7, which tmux keeps with the pane whether
/// or not a client is there): `idle` at its prompt, `jobs` there with
/// jobs in the background, `run` while a command runs. None for a shell
/// that says nothing of the kind.
pub fn shell_state(path: &str) -> Option<&str> {
    let (_, word) = path.rsplit_once("#shellder=")?;
    ["idle", "jobs", "run"].into_iter().find(|w| *w == word)
}

/// tmux's own test for a shell at its prompt with nothing left running.
pub const IS_IDLE: &str = "#{m:*shellder=idle,#{pane_path}}";

/// Whether the session was shown before, what its shell last said and
/// the command it started last: read by `word`.
pub fn ask_word(pane: &str) -> String {
    format!("display-message -p -t {pane} '#{{{SEEN}}}\t#{{pane_path}}\t#{{{CMD}}}'")
}

/// The answer to `ask_word` as the marks of the shell integration the
/// terminal missed (`capture` has no mark in it): the directory, a
/// prompt (`back=1`, for one come back to) and, while a command runs,
/// its start, with when (`start=`) and its words. Empty for a shell that
/// says nothing.
pub fn word(line: &[u8]) -> Vec<u8> {
    let line = text(line);
    let mut f = line.splitn(3, '\t');
    let seen = f.next() == Some("1");
    let path = f.next().unwrap_or("");
    let (at, cmd) = f.next().and_then(|c| c.split_once(' ')).unwrap_or(("", ""));
    let Some(state) = shell_state(path) else {
        return Vec::new();
    };
    if path.chars().any(char::is_control) {
        return Vec::new();
    }
    let back = if seen { ";back=1" } else { "" };
    let mut out = format!("\x1b]7;{path}\x07\x1b]133;A{back}\x07");
    if state == "run" {
        out.push_str("\x1b]133;C");
        if at.parse::<u64>().is_ok() {
            out.push_str(&format!(";start={at};cmdline_url="));
            for b in cmd.bytes() {
                if b.is_ascii_alphanumeric() {
                    out.push(b as char);
                } else {
                    out.push_str(&format!("%{b:02X}"));
                }
            }
        }
        out.push('\x07');
    }
    out.into_bytes()
}

/// An option of the pane's session set to `value`, whatever is in it:
/// every byte in octal, so nothing is the command's own syntax.
pub fn set(pane: &str, option: &str, value: &str) -> String {
    let octal: String = value.bytes().map(|b| format!("\\{b:03o}")).collect();
    format!("set-option -t {pane} {option} \"{octal}\"")
}

pub fn unset(pane: &str, option: &str) -> String {
    format!("set-option -u -t {pane} {option}")
}

/// The session ended, if its shell is at its prompt with nothing left
/// running: tmux looks and ends it in one go.
pub fn end_if_idle(pane: &str) -> String {
    format!("if-shell -F -t {pane} '{IS_IDLE}' 'kill-session -t {pane}'")
}

/// Flow control, from tmux 3.2 on: output a client has not taken for
/// `seconds` is held back (`%pause`) instead of the client being thrown
/// out as too slow; the output then comes as `%extended-output`.
pub fn pause_after(seconds: u32) -> String {
    format!("refresh-client -f pause-after={seconds}")
}

/// A paused pane goes on.
pub fn resume(pane: &str) -> String {
    format!("refresh-client -A '{pane}:continue'")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(lines: &[&str]) -> Vec<Event> {
        let mut p = Parser::new();
        lines.iter().filter_map(|l| p.line(l.as_bytes())).collect()
    }

    #[test]
    fn output_is_what_the_program_wrote() {
        assert_eq!(
            unescape(br"a\033]133;A\007b\011c\134d\015\012"),
            b"a\x1b]133;A\x07b\tc\\d\r\n"
        );
        // A backslash tmux did not write, a number too large, a line cut
        // short: left as they are.
        assert_eq!(unescape(br"\q \777 \01"), br"\q \777 \01");
        assert_eq!(unescape(b""), b"");
        // Bytes above 127 are not escaped: a UTF-8 letter comes whole.
        assert_eq!(unescape("中\\033[m".as_bytes()), "中\x1b[m".as_bytes());
        assert_eq!(
            events(&[r"%output %0 $ echo hi\015\012", "%output %12 "]),
            vec![
                Event::Output {
                    pane: "%0".into(),
                    data: b"$ echo hi\r\n".to_vec()
                },
                Event::Output {
                    pane: "%12".into(),
                    data: Vec::new()
                },
            ]
        );
    }

    #[test]
    fn a_shells_word_comes_as_the_marks_it_missed() {
        let of = |l: &str| String::from_utf8(word(l.as_bytes())).unwrap();
        // A new one, at its first prompt; one come back to.
        assert_eq!(
            of("\tfile://h/a%20b#shellder=idle\t"),
            "\x1b]7;file://h/a%20b#shellder=idle\x07\x1b]133;A\x07"
        );
        assert_eq!(
            of("1\tfile://h/a#shellder=jobs\t12 make"),
            "\x1b]7;file://h/a#shellder=jobs\x07\x1b]133;A;back=1\x07"
        );
        // One at work: since when, and the command, whatever is in it.
        assert_eq!(
            of("1\tfile://h/a#shellder=run\t1700000000 a \x07;é"),
            "\x1b]7;file://h/a#shellder=run\x07\x1b]133;A;back=1\x07\
             \x1b]133;C;start=1700000000;cmdline_url=a%20%07%3B%C3%A9\x07"
        );
        // A shell without the integration, another's word, a path that
        // is none.
        for none in [
            "",
            "1\t\t",
            "1\tfile://h/a\t1 x",
            "1\tfile://h/a#shellder=no\t",
            "1\t\x1b]#shellder=idle\t",
        ] {
            assert_eq!(of(none), "", "{none:?}");
        }
        assert_eq!(
            set("%3", CMD, "1 a\"é"),
            "set-option -t %3 @shellder-cmd \"\\061\\040\\141\\042\\303\\251\""
        );
    }

    #[test]
    fn another_client_on_the_session_is_told() {
        assert_eq!(
            events(&["%client-session-changed client-12 $0 s1"]),
            vec![Event::Joined {
                session: "s1".into()
            }]
        );
    }

    #[test]
    fn extended_output_is_output_too() {
        assert_eq!(
            events(&[
                r"%extended-output %0 0 : flow\015\012",
                "%extended-output %3 1200 later : a : b"
            ]),
            vec![
                Event::Output {
                    pane: "%0".into(),
                    data: b"flow\r\n".to_vec()
                },
                Event::Output {
                    pane: "%3".into(),
                    data: b"a : b".to_vec()
                },
            ]
        );
        assert_eq!(events(&["%extended-output %0 0"]), vec![]);
    }

    #[test]
    fn a_block_is_a_commands_answer_whatever_its_lines_begin_with() {
        let got = events(&[
            "%begin 1797621014 294 1",
            "%0 2,29 176",
            "%output %0 not output: a line of the pane",
            "%end 1797621014 999 1",
            "%end 1797621014 294 1",
            "%window-add @1",
        ]);
        assert_eq!(
            got,
            vec![
                Event::Reply {
                    number: 294,
                    ok: true,
                    lines: vec![
                        b"%0 2,29 176".to_vec(),
                        b"%output %0 not output: a line of the pane".to_vec(),
                        b"%end 1797621014 999 1".to_vec(),
                    ],
                },
                Event::Other("window-add".into()),
            ]
        );
    }

    #[test]
    fn an_error_is_an_answer_that_failed() {
        assert_eq!(
            events(&["%begin 5 7 1", "unknown command: nope", "%error 5 7 1"]),
            vec![Event::Reply {
                number: 7,
                ok: false,
                lines: vec![b"unknown command: nope".to_vec()]
            }]
        );
        // An empty answer.
        assert_eq!(
            events(&["%begin 5 8 1", "%end 5 8 1"]),
            vec![Event::Reply {
                number: 8,
                ok: true,
                lines: vec![]
            }]
        );
    }

    #[test]
    fn the_rest_of_what_tmux_says() {
        assert_eq!(
            events(&[
                "%exit",
                "%exit server exited",
                "%pause %0",
                "%continue %0",
                "%session-changed $0 tab1",
                "plain",
                ""
            ]),
            vec![
                Event::Exit { reason: None },
                Event::Exit {
                    reason: Some("server exited".into())
                },
                Event::Paused { pane: "%0".into() },
                Event::Continued { pane: "%0".into() },
                Event::Other("session-changed".into()),
            ]
        );
        // A client on a terminal gets its lines with a carriage return.
        assert_eq!(events(&["%exit\r"]), vec![Event::Exit { reason: None }]);
    }

    #[test]
    fn what_is_typed_goes_in_as_hex() {
        assert_eq!(
            keys("%0", b"ls -l\r"),
            vec!["send-keys -t %0 -H 6c 73 20 2d 6c 0d"]
        );
        assert_eq!(
            keys("%0", b"\x1b[A;'\"\\"),
            vec!["send-keys -t %0 -H 1b 5b 41 3b 27 22 5c"]
        );
        assert!(keys("%0", b"").is_empty());
        // A paste goes in several lines, every byte once and in order.
        let paste: Vec<u8> = (0..700u32).map(|i| (i % 251) as u8).collect();
        let lines = keys("%1", &paste);
        assert_eq!(lines.len(), 3);
        let back: Vec<u8> = lines
            .iter()
            .flat_map(|l| l.strip_prefix("send-keys -t %1 -H ").unwrap().split(' '))
            .map(|h| u8::from_str_radix(h, 16).unwrap())
            .collect();
        assert_eq!(back, paste);
    }

    #[test]
    fn the_commands_as_tmux_takes_them() {
        assert_eq!(resize(100, 30), "refresh-client -C 100x30");
        assert_eq!(resize(0, 0), "refresh-client -C 1x1");
        assert_eq!(capture("%0"), "capture-pane -p -e -J -S - -t %0");
        assert_eq!(pause_after(2), "refresh-client -f pause-after=2");
        assert_eq!(resume("%0"), "refresh-client -A '%0:continue'");
        assert_eq!(
            state(b"%0 2 29 0 100 30"),
            Some(State {
                pane: "%0".into(),
                cursor: (2, 29),
                alternate: false,
                size: (100, 30),
                app_cursor: false,
                app_keypad: false,
                cursor_shown: true,
                mouse: [false; 4],
                bracketed_paste: false,
            })
        );
        assert_eq!(state(b"%4 0 0 1 80 24").map(|s| s.alternate), Some(true));
        assert_eq!(state(b"%0 2 29"), None);
    }

    #[test]
    fn the_state_reads_with_and_without_the_modes() {
        let s = state(b"%3 7 29 1 100 30 1 0 0 1 0 0 1 1").unwrap();
        assert_eq!(
            (s.pane.as_str(), s.cursor, s.size),
            ("%3", (7, 29), (100, 30))
        );
        assert!(s.alternate && s.app_cursor && !s.app_keypad && !s.cursor_shown);
        assert_eq!(s.mouse, [true, false, false, true]);
        assert!(s.bracketed_paste);
        // A tmux that knows none of the modes' words leaves them empty.
        let s = state(b"%0 0 0 0 80 24       ").unwrap();
        assert!(!s.alternate && !s.app_cursor && s.cursor_shown && !s.bracketed_paste);
        assert_eq!(s.mouse, [false; 4]);
        assert!(state(b"no pane").is_none());
        assert!(ask_state("").starts_with("display-message -p '#{pane_id}"));
        assert!(ask_state("%2").starts_with("display-message -p -t %2 '"));
    }

    #[test]
    fn a_terminal_that_came_back_is_drawn_what_the_pane_holds() {
        let mut s = state(b"%0 2 1 0 80 2 0 0 1 0 0 0 0 0").unwrap();
        let text = |b: Vec<u8>| String::from_utf8(b).unwrap();
        let got = text(restore(
            &s,
            &[],
            &[b"old".to_vec(), b"one".to_vec(), b"$ x".to_vec()],
        ));
        assert!(
            got.contains("\x1b[2J\x1b[3Jold\x1b[0m\r\none\x1b[0m\r\n$ x\x1b[0m\x1b[2;3H"),
            "{got:?}"
        );
        assert!(
            got.ends_with("\x1b[?1l\x1b>\x1b[?2004l\x1b[?25h"),
            "{got:?}"
        );
        assert!(!got.contains("\x1b[?1049h"));
        // Under a full-screen program: the screen under it first, then
        // the program's own, and the modes it set.
        s.alternate = true;
        s.app_cursor = true;
        s.mouse = [false, true, false, true];
        s.cursor_shown = false;
        let got = text(restore(
            &s,
            &[b"shell".to_vec()],
            &[b"vim".to_vec(), b"~".to_vec()],
        ));
        assert!(
            got.contains("shell\x1b[0m\x1b[?1049h\x1b[H\x1b[2Jvim\x1b[0m\r\n~\x1b[0m\x1b[2;3H"),
            "{got:?}"
        );
        assert!(
            got.ends_with("\x1b[?1h\x1b>\x1b[?1002h\x1b[?1006h\x1b[?2004l\x1b[?25l"),
            "{got:?}"
        );
    }
}
