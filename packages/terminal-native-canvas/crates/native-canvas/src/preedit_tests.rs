use super::*;

const ONE_CHAR: u32 = 1 << 16;

#[test]
fn latin_preedit_starts_at_the_cursor() {
    let (words, text) = encode("ni", 3, 1, 80);
    assert_eq!(words, [3, 1, 1 | ONE_CHAR, 4, 1, 1 | ONE_CHAR]);
    assert_eq!(text, "ni");
}

#[test]
fn wide_characters_take_two_cells() {
    let (words, text) = encode("你a", 0, 0, 80);
    assert_eq!(words, [0, 0, 2 | ONE_CHAR, 2, 0, 1 | ONE_CHAR]);
    assert_eq!(text, "你a");
}

#[test]
fn preedit_past_the_right_edge_is_dropped() {
    let (words, text) = encode("abc", 78, 0, 80);
    assert_eq!(words, [78, 0, 1 | ONE_CHAR, 79, 0, 1 | ONE_CHAR]);
    assert_eq!(text, "ab");
}

#[test]
fn empty_preedit_clears_the_layer() {
    assert_eq!(encode("", 5, 5, 80), (vec![], String::new()));
}
