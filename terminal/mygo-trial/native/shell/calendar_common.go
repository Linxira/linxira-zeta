// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

type calendarWarning struct {
	File   string `json:"file"`
	Reason string `json:"reason"`
}

type calendarEventWire struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Start     string   `json:"start"`
	End       string   `json:"end"`
	AllDay    bool     `json:"allDay"`
	Location  string   `json:"location"`
	Notes     string   `json:"notes"`
	Tags      []string `json:"tags"`
	Project   string   `json:"project"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

type calendarAPIResponse struct {
	Cwd      string              `json:"cwd"`
	Events   []calendarEventWire `json:"events"`
	Warnings []calendarWarning   `json:"warnings"`
}

type calendarEvent struct {
	ID            string
	Title         string
	Start         string
	End           string
	AllDay        bool
	StartTime     time.Time
	EndTime       time.Time
	StartDateOnly bool
	EndDateOnly   bool
	HasEnd        bool
	Location      string
	Notes         string
	Tags          []string
	Project       string
}

func parseCalendarInstantGo(raw string) (time.Time, bool, error) {
	text := strings.TrimSpace(raw)
	if text == "" {
		return time.Time{}, false, fmt.Errorf("empty calendar instant")
	}
	if len(text) == 10 && text[4] == '-' && text[7] == '-' {
		parsed, err := time.ParseInLocation("2006-01-02", text, time.Local)
		if err != nil {
			return time.Time{}, true, err
		}
		return parsed, true, nil
	}
	layouts := []string{
		time.RFC3339Nano,
		"2006-01-02T15:04Z07:00",
		"2006-01-02T15:04:05Z07:00",
		"2006-01-02T15:04-0700",
		"2006-01-02T15:04:05-0700",
		"2006-01-02T15:04:05.999-0700",
	}
	for _, layout := range layouts {
		if parsed, err := time.Parse(layout, text); err == nil {
			return parsed, false, nil
		}
	}
	return time.Time{}, false, fmt.Errorf("invalid calendar instant %q", raw)
}

func parseCalendarEvent(w calendarEventWire) (calendarEvent, bool) {
	start, startDateOnly, err := parseCalendarInstantGo(w.Start)
	if err != nil {
		return calendarEvent{}, false
	}
	ev := calendarEvent{
		ID:            w.ID,
		Title:         w.Title,
		Start:         w.Start,
		End:           w.End,
		AllDay:        w.AllDay,
		StartTime:     start,
		StartDateOnly: startDateOnly,
		Location:      w.Location,
		Notes:         w.Notes,
		Tags:          append([]string(nil), w.Tags...),
		Project:       w.Project,
	}
	if strings.TrimSpace(w.End) != "" {
		end, endDateOnly, err := parseCalendarInstantGo(w.End)
		if err != nil || !end.After(start) {
			return calendarEvent{}, false
		}
		ev.End = w.End
		ev.EndTime = end
		ev.EndDateOnly = endDateOnly
		ev.HasEnd = true
	}
	return ev, true
}

func parseCalendarEvents(wire []calendarEventWire) []calendarEvent {
	out := make([]calendarEvent, 0, len(wire))
	for _, item := range wire {
		if ev, ok := parseCalendarEvent(item); ok {
			out = append(out, ev)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if !out[i].StartTime.Equal(out[j].StartTime) {
			return out[i].StartTime.Before(out[j].StartTime)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func calendarEventEnd(ev calendarEvent, loc *time.Location) time.Time {
	if ev.HasEnd {
		return ev.EndTime
	}
	if ev.AllDay || ev.StartDateOnly {
		start := ev.StartTime.In(loc)
		return time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, 1)
	}
	return ev.StartTime
}

func calendarEventDayKeys(ev calendarEvent, loc *time.Location) []string {
	if loc == nil {
		loc = time.Local
	}
	startLocal := ev.StartTime.In(loc)
	startDay := time.Date(startLocal.Year(), startLocal.Month(), startLocal.Day(), 0, 0, 0, 0, loc)
	end := calendarEventEnd(ev, loc).In(loc)
	var keys []string
	if !ev.HasEnd && (ev.AllDay || ev.StartDateOnly) {
		keys = append(keys, startDay.Format("2006-01-02"))
		return keys
	}
	if !ev.HasEnd {
		keys = append(keys, startDay.Format("2006-01-02"))
		return keys
	}
	for day := startDay; day.Before(end) || day.Equal(startDay); day = day.AddDate(0, 0, 1) {
		dayEnd := day.AddDate(0, 0, 1)
		if dayEnd.After(ev.StartTime.In(loc)) && day.Before(end) {
			keys = append(keys, day.Format("2006-01-02"))
		}
		if !day.AddDate(0, 0, 1).Before(end) {
			break
		}
	}
	return keys
}

func calendarEventsByDay(events []calendarEvent, loc *time.Location) map[string][]calendarEvent {
	out := make(map[string][]calendarEvent)
	for _, ev := range events {
		for _, key := range calendarEventDayKeys(ev, loc) {
			out[key] = append(out[key], ev)
		}
	}
	return out
}

func upcomingCalendarEvents(events []calendarEvent, now time.Time, loc *time.Location, limit int) []calendarEvent {
	if loc == nil {
		loc = time.Local
	}
	var out []calendarEvent
	for _, ev := range events {
		end := calendarEventEnd(ev, loc)
		if !end.After(now) && !end.Equal(now) {
			continue
		}
		out = append(out, ev)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if !out[i].StartTime.Equal(out[j].StartTime) {
			return out[i].StartTime.Before(out[j].StartTime)
		}
		return out[i].ID < out[j].ID
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

func formatCalendarEventWhen(ev calendarEvent, loc *time.Location, locale string) string {
	if loc == nil {
		loc = time.Local
	}
	start := ev.StartTime.In(loc)
	if ev.AllDay || ev.StartDateOnly {
		if ev.HasEnd && ev.EndDateOnly {
			endDay := ev.EndTime.In(loc).AddDate(0, 0, -1)
			if endDay.After(start) {
				return fmt.Sprintf("%s – %s", start.Format("2006-01-02"), endDay.Format("2006-01-02"))
			}
		}
		return start.Format("2006-01-02")
	}
	when := start.Format("2006-01-02 15:04")
	if ev.HasEnd {
		end := ev.EndTime.In(loc)
		if end.Year() == start.Year() && end.YearDay() == start.YearDay() {
			when += "–" + end.Format("15:04")
		} else {
			when += " – " + end.Format("2006-01-02 15:04")
		}
	}
	return when
}

// calendarCacheState is the shared per-App cache behind the Calendar block and
// the System Info calendar card. One fetch covers the visible month grid plus
// a 30-day upcoming window.
type calendarCacheState struct {
	mu       sync.Mutex
	rev      *ui.Signal[int]
	cwd      string
	from     time.Time
	to       time.Time
	events   []calendarEvent
	warnings []calendarWarning
	loadedAt time.Time
	loading  bool
	offline  bool
	err      string
	seq      uint64
}

var calendarCacheStates sync.Map // *App -> *calendarCacheState

func (a *App) calendarCache() *calendarCacheState {
	if value, ok := calendarCacheStates.Load(a); ok {
		return value.(*calendarCacheState)
	}
	state := &calendarCacheState{rev: ui.NewSignal(0)}
	actual, _ := calendarCacheStates.LoadOrStore(a, state)
	return actual.(*calendarCacheState)
}

func cleanupCalendarStates(a *App) {
	calendarCacheStates.Delete(a)
}

func (a *App) bumpCalendarRevision() {
	state := a.calendarCache()
	a.post(func() {
		state.rev.Set(state.rev.Peek() + 1)
	})
}

type calendarCacheSnapshot struct {
	Cwd      string
	From     time.Time
	To       time.Time
	Events   []calendarEvent
	Warnings []calendarWarning
	Loaded   bool
	Loading  bool
	Offline  bool
	Err      string
}

func (a *App) calendarSnapshot() calendarCacheSnapshot {
	state := a.calendarCache()
	state.mu.Lock()
	defer state.mu.Unlock()
	return calendarCacheSnapshot{
		Cwd:      state.cwd,
		From:     state.from,
		To:       state.to,
		Events:   append([]calendarEvent(nil), state.events...),
		Warnings: append([]calendarWarning(nil), state.warnings...),
		Loaded:   !state.loadedAt.IsZero(),
		Loading:  state.loading,
		Offline:  state.offline,
		Err:      state.err,
	}
}

func sameCalendarWindow(a, b time.Time) bool {
	return a.Equal(b)
}

func calendarMonthWindow(now time.Time, locale string) (time.Time, time.Time) {
	weekStart := calendarWeekStart(locale)
	loc := now.Location()
	year, month, _ := now.In(loc).Date()
	first := time.Date(year, month, 1, 0, 0, 0, 0, loc)
	offset := (int(first.Weekday()) - int(weekStart) + 7) % 7
	start := first.AddDate(0, 0, -offset)
	nextMonth := time.Date(year, month+1, 1, 0, 0, 0, 0, loc)
	lastDay := nextMonth.AddDate(0, 0, -1)
	weekEnd := (weekStart + 6) % 7
	for lastDay.Weekday() != weekEnd {
		lastDay = lastDay.AddDate(0, 0, 1)
	}
	gridEnd := lastDay.AddDate(0, 0, 1)
	return start, gridEnd.AddDate(0, 0, 30)
}

func (a *App) ensureCalendarEvents(cwd string, from, to time.Time) {
	if a == nil {
		return
	}
	state := a.calendarCache()
	cwd = strings.TrimSpace(cwd)
	state.mu.Lock()
	if cwd == "" {
		changed := state.cwd != "" || len(state.events) > 0 || state.offline
		state.cwd = ""
		state.events = nil
		state.warnings = nil
		state.loadedAt = time.Time{}
		state.loading = false
		state.offline = false
		state.err = ""
		state.seq++
		state.mu.Unlock()
		if changed {
			a.bumpCalendarRevision()
		}
		return
	}
	if state.cwd == cwd && sameCalendarWindow(state.from, from) && sameCalendarWindow(state.to, to) {
		if state.loading || (!state.loadedAt.IsZero() && time.Since(state.loadedAt) < 30*time.Second) {
			state.mu.Unlock()
			return
		}
	}
	state.seq++
	seq := state.seq
	state.cwd = cwd
	state.from = from
	state.to = to
	state.loading = true
	state.err = ""
	state.mu.Unlock()

	go func() {
		query := url.Values{}
		query.Set("cwd", cwd)
		query.Set("from", from.Format(time.RFC3339))
		query.Set("to", to.Format(time.RFC3339))
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		var response calendarAPIResponse
		err := a.serveAPIGet(ctx, "/api/calendar?"+query.Encode(), &response)
		if err != nil {
			state.mu.Lock()
			if state.seq != seq {
				state.mu.Unlock()
				return
			}
			state.loading = false
			state.offline = true
			state.err = err.Error()
			state.mu.Unlock()
			a.bumpCalendarRevision()
			return
		}
		events := parseCalendarEvents(response.Events)
		state.mu.Lock()
		if state.seq != seq {
			state.mu.Unlock()
			return
		}
		state.events = events
		state.warnings = append([]calendarWarning(nil), response.Warnings...)
		state.loadedAt = time.Now()
		state.loading = false
		state.offline = false
		state.err = ""
		state.mu.Unlock()
		a.bumpCalendarRevision()
	}()
}

// renderMonthCalendarEvents draws a month grid with event dots. selected is
// the civil date (YYYY-MM-DD) to highlight; onSelect, when non-nil, makes each
// day clickable.
func renderMonthCalendarEvents(now time.Time, locale string, eventsByDay map[string][]calendarEvent, selected string, onSelect func(time.Time)) {
	weekStart := calendarWeekStart(locale)
	ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Text(formatMonthTitle(now.Year(), now.Month(), locale)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.TextAlign(s.Center), s.SingleLine(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.MinWidth(s.Px(0)),
		).Children(func() {
			for i := range 7 {
				weekday := time.Weekday((int(weekStart) + i) % 7)
				ui.Text(i18n.T(locale, i18n.SysinfoWeekdayShortKey(weekday))).Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS), muted,
					s.TextAlign(s.Center), s.SingleLine(true),
				)
			}
		})
		for _, week := range buildMonthCalendarCells(now, weekStart) {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.MinWidth(s.Px(0)),
			).Children(func() {
				for _, cell := range week {
					key := cell.Date.Format("2006-01-02")
					dayEvents := eventsByDay[key]
					style := s.Of(
						s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Px(28)),
						s.Radius(theme.RadiusSM), s.Direction(s.Vertical),
						s.Align(s.Center), s.Justify(s.Center), s.Gap(1),
						s.FontSize(theme.FontXS), s.SingleLine(true),
					)
					if !cell.InMonth {
						style = s.Of(style, muted)
					}
					if cell.Today {
						style = s.Of(
							style, s.Background(s.Palette.Accent),
							s.TextColor(s.Palette.AccentText), s.FontWeight(s.Semibold),
						)
					} else if key == selected {
						style = s.Of(
							style, s.Background(s.Palette.SurfaceHover),
							s.FontWeight(s.Semibold),
						)
					} else {
						style = s.Of(style, s.Hover(s.Background(s.Palette.SurfaceHover)))
					}
					if onSelect != nil {
						style = s.Of(style, s.Cursor(s.CursorPointer))
					}
					cellEl := ui.Box().Style(style)
					if onSelect != nil {
						cellEl = cellEl.OnClick(func() { onSelect(cell.Date) })
					}
					cellEl.Children(func() {
						ui.Text(strconv.Itoa(cell.Day))
						ui.Row().Style(
							s.Height(s.Px(4)), s.Direction(s.Horizontal),
							s.Align(s.Center), s.Justify(s.Center), s.Gap(2),
						).Children(func() {
							limit := len(dayEvents)
							if limit > 3 {
								limit = 3
							}
							for i := 0; i < limit; i++ {
								dotColor := s.Palette.Accent
								if cell.Today {
									dotColor = s.Palette.AccentText
								}
								ui.Box().Style(
									s.Width(s.Px(4)), s.Height(s.Px(4)), s.Radius(2),
									s.Background(dotColor),
								)
							}
						})
					})
				}
			})
		}
	})
}

func (a *App) retryCalendar(cwd string, from, to time.Time) {
	if a == nil || strings.TrimSpace(cwd) == "" {
		return
	}
	state := a.calendarCache()
	state.mu.Lock()
	state.loadedAt = time.Time{}
	state.offline = false
	state.err = ""
	state.mu.Unlock()
	a.ensureCalendarEvents(cwd, from, to)
}

// renderCalendarUpcoming renders the shared "Upcoming" list used by the
// System Info calendar card and the Calendar block.
func (a *App) renderCalendarUpcoming(cs calendarCacheSnapshot, now time.Time, locale string, limit int) {
	ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Text(a.t(i18n.SysinfoUpcoming)).Style(
			s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), muted,
		)
		if cs.Offline && !cs.Loaded {
			ui.Text(a.t(i18n.SysinfoCalendarOffline)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
			widgets.PrimaryButton(a.t(i18n.SysinfoCalendarRetry), func() {
				a.retryCalendar(cs.Cwd, cs.From, cs.To)
			})
			return
		}
		upcoming := upcomingCalendarEvents(cs.Events, now, time.Local, limit)
		if len(upcoming) == 0 {
			ui.Text(a.t(i18n.SysinfoNoUpcoming)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		} else {
			for _, ev := range upcoming {
				ev := ev
				ui.Row().Style(
					s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
					s.Align(s.Center), s.Gap(theme.SpaceSM),
				).Children(func() {
					ui.Text(formatCalendarEventWhen(ev, time.Local, locale)).Style(
						s.FontSize(theme.FontXS), muted, s.NoShrink(true),
					)
					ui.Text(ev.Title).Style(
						s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
						s.SingleLine(true), s.Ellipsis("…"),
					)
				})
			}
		}
		if cs.Offline {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Text(a.t(i18n.SysinfoCalendarOffline)).Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS), muted,
				)
				widgets.PrimaryButton(a.t(i18n.SysinfoCalendarRetry), func() {
					a.retryCalendar(cs.Cwd, cs.From, cs.To)
				})
			})
		}
	})
}
