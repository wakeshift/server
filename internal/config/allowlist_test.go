package config

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestParseAllowlist(t *testing.T) {
	for in, want := range map[string]map[string]bool{
		"":             {"poker": false},
		"off":          {"poker": false},
		"all":          {"poker": true, "cards": true},
		"poker":        {"poker": true, "cards": false},
		"poker, cards": {"poker": true, "cards": true, "chess": false},
		" rehearsal ":  {"rehearsal": true},
	} {
		a, err := ParseAllowlist(in)
		if err != nil {
			t.Fatalf("%q: %v", in, err)
		}
		for app, ok := range want {
			if a.Allows(app) != ok {
				t.Errorf("%q allows %s: %v, want %v", in, app, a.Allows(app), ok)
			}
		}
	}
	for _, bad := range []string{"on", "Poker", "poker,,cards", "a", "poker;cards"} {
		if _, err := ParseAllowlist(bad); err == nil {
			t.Errorf("%q parsed", bad)
		}
	}
}

func TestQuoteKeepsRunesWhole(t *testing.T) {
	for name, tc := range map[string]struct{ in, want string }{
		"short ascii":        {"poker", `"poker"`},
		"40 bytes":           {strings.Repeat("a", 40), `"` + strings.Repeat("a", 40) + `"`},
		"long ascii":         {strings.Repeat("a", 41), `"` + strings.Repeat("a", 40) + `…"`},
		"2-byte over 40":     {strings.Repeat("a", 39) + "é" + "tail", `"` + strings.Repeat("a", 39) + `…"`},
		"3-byte over 40":     {strings.Repeat("a", 39) + "中" + "tail", `"` + strings.Repeat("a", 39) + `…"`},
		"3-byte ends at 40":  {strings.Repeat("a", 37) + "中" + "tail", `"` + strings.Repeat("a", 37) + "中" + `…"`},
		"4-byte over 40":     {strings.Repeat("a", 39) + "🚀" + "tail", `"` + strings.Repeat("a", 39) + `…"`},
		"4-byte over 40 (2)": {strings.Repeat("a", 38) + "🚀" + "tail", `"` + strings.Repeat("a", 38) + `…"`},
		"4-byte ends at 40":  {strings.Repeat("a", 36) + "🚀" + "tail", `"` + strings.Repeat("a", 36) + "🚀" + `…"`},
		"4-byte exactly 40":  {strings.Repeat("a", 36) + "🚀", `"` + strings.Repeat("a", 36) + "🚀" + `"`},
	} {
		got := quote(tc.in)
		if !utf8.ValidString(got) {
			t.Errorf("%s: %q is not valid UTF-8", name, got)
		}
		if got != tc.want {
			t.Errorf("%s: quote = %q, want %q", name, got, tc.want)
		}
	}
}
