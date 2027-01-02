//! The order names with numbers in them are listed in.

/// The Finder's order: case-insensitive, with runs of digits compared as
/// numbers ("file2" before "file10").
pub fn natural_compare(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let (ac, bc): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let (mut i, mut j) = (0, 0);
    while i < ac.len() && j < bc.len() {
        if ac[i].is_ascii_digit() && bc[j].is_ascii_digit() {
            let si = i;
            while i < ac.len() && ac[i].is_ascii_digit() {
                i += 1;
            }
            let sj = j;
            while j < bc.len() && bc[j].is_ascii_digit() {
                j += 1;
            }
            let na: String = ac[si..i].iter().collect();
            let nb: String = bc[sj..j].iter().collect();
            let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
            match ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb)) {
                Equal => continue,
                o => return o,
            }
        }
        let (x, y) = (
            ac[i].to_lowercase().next().unwrap_or(ac[i]),
            bc[j].to_lowercase().next().unwrap_or(bc[j]),
        );
        if x != y {
            return x.cmp(&y);
        }
        i += 1;
        j += 1;
    }
    (ac.len() - i).cmp(&(bc.len() - j))
}
